// What this site can do, without a page: list releases, run a test on one release, sweep
// them all, read release notes and replay a card.
//
// The page, its own agents and the agents of other sites all come through here, so there
// is one set of rules for everyone.

import { cardLink, compareWithCard, makeCard, canMakeCard, readCard, unpackCard } from "../repro-card/card.js";
import { checkPackageName, checkVersion, compareVersions, fetchReleases, withinRange } from "../repro-card/releases.js";
import { ReproRunner } from "../repro-card/runner.js";
import { formatValue, kindOf, parseExpected } from "../repro-card/values.js";
import { tell } from "../repro-card/verdict.js";
import { readRepository, readUsage } from "./package-info.js";
import { readReleaseNotes } from "./release-notes.js";

export const CARD_PAGE = new URL("../card.html", import.meta.url).href;

export class Bench {
  #runner;
  #releases = new Map();
  #notes = new Map();
  #repositories = new Map();

  constructor({ runner = new ReproRunner() } = {}) {
    this.#runner = runner;
  }

  /** Every release of a package. Asked once per visit. */
  releasesOf(packageName) {
    const name = checkPackageName(packageName);
    return remember(this.#releases, name, () => fetchReleases(name));
  }

  /** What an agent needs to know before it writes a test. */
  async listReleases({ package: packageName }, { signal } = {}) {
    const releases = await this.releasesOf(packageName);
    const [exported, usage, repository] = await Promise.all([
      this.#runner.exports(releases.name, releases.latest, { signal }).catch((error) => String(error.message)),
      readUsage(releases.name, releases.latest, { signal }).catch(() => ""),
      this.repositoryOf(releases.name).catch(() => null),
    ]);
    return { ...releases, exports: exported, usage, repository: repository && `${repository.owner}/${repository.repo}` };
  }

  /** Run a test on one release. The newest one, unless a version is given. */
  async runCase({ package: packageName, version, test, expect }, { signal } = {}) {
    const releases = await this.releasesOf(packageName);
    const expected = readExpected(expect);
    const testError = await this.#runner.compile(test, { signal });
    if (testError) throw new Error(`The test cannot be read as JavaScript. ${testError}`);
    const result = await this.#runner.check({ package: releases.name, version: version ? checkVersion(version) : releases.latest, test, expect: expected }, { signal });
    return { package: releases.name, expected, ...result };
  }

  /**
   * Run a test on every release and judge the answers.
   *
   * onStart(sweep) is called once the releases are known, onResult(result) after each one.
   * Gives {bug, expected, versions, prereleases, results, verdict, limitMs, made}.
   */
  async sweep(bug, { signal, onStart, onResult } = {}) {
    const { package: packageName, test, expect, from = "", to = "" } = bug;
    const expected = readExpected(expect);
    const [first, last] = [from && checkVersion(from), to && checkVersion(to)];
    if (first && last && compareVersions(first, last) > 0) throw new Error(`${first} comes after ${last}. Swap the two versions.`);
    const { name, versions: all, prereleases } = await this.releasesOf(packageName);
    const versions = withinRange(all, first, last);
    if (versions.length < 2) throw new Error(versions.length ? `Only ${versions[0]} is left to run. It takes at least two releases to find a change.` : "No release falls between those two versions.");
    onStart?.({ package: name, versions, prereleases });
    const { results, verdict } = await this.#runner.sweep({ package: name, versions, test, expect: expected }, { signal, onResult });
    return { bug: { ...bug, package: name }, expected, versions, prereleases, results, verdict, limitMs: this.#runner.runLimit, made: new Date() };
  }

  /** The maintainers' notes for one release. */
  readNotes({ package: packageName, version }) {
    const [name, number] = [checkPackageName(packageName), checkVersion(version)];
    return remember(this.#notes, `${name}@${number}`, () => readReleaseNotes(name, number));
  }

  /** The GitHub repository of a package, or null. */
  async repositoryOf(packageName) {
    const { name, latest } = await this.releasesOf(packageName);
    return remember(this.#repositories, name, () => readRepository(name, latest));
  }

  /**
   * Run someone else's card again, on every release there is today.
   *
   * Gives {card, before, after, comparison}: what the card says and what happened here.
   */
  async replay(input, { signal, onStart, onResult } = {}) {
    const { card, ...before } = await openCard(input);
    const { versions: all } = await this.releasesOf(card.package);
    const listed = Object.keys(card.answers).sort(compareVersions);
    // A card made from part of the releases is rerun on the same part, and on what came after.
    const versions = withinRange(all, listed[0], "");
    onStart?.({ package: card.package, versions });
    const after = await this.#runner.sweep({ package: card.package, versions, test: card.test, expect: card.expect, runs: Math.max(2, card.runs), limitMs: card.limitMs }, { signal, onResult });
    return { card, before, after, comparison: compareWithCard(before, after.results) };
  }

  close() {
    this.#runner.close();
  }
}

/** Keep the answer to a question, unless it failed. */
function remember(answers, key, ask) {
  if (!answers.has(key)) {
    const answer = ask();
    answers.set(key, answer);
    answer.catch(() => answers.delete(key));
  }
  return answers.get(key);
}

function readExpected(expect) {
  if (typeof expect !== "string" || !expect.trim()) throw new Error("Say what the right answer is.");
  return parseExpected(expect);
}

/** Open a card from its JSON, from a link to it, or from the part of a link after #card=. */
export async function openCard(input) {
  const text = String(input ?? "").trim();
  if (!text) throw new Error("Give me a card: its link, or what is in its file.");
  if (text.startsWith("{")) return readCard(text);
  return unpackCard(/#card=([\w-]*)/.exec(text)?.[1] ?? text);
}

/** Turn a finished sweep into a card and its link. Null when no release shows the bug. */
export async function cardFrom({ bug, expected, results, verdict, limitMs, made }) {
  if (!canMakeCard(verdict)) return null;
  const card = makeCard({ title: bug.title, package: bug.package, test: bug.test, expect: expected, results, verdict, limitMs, made });
  return { card, link: await cardLink(card, CARD_PAGE) };
}

const RESULT_WORDS = { pass: "passes", fail: "fails", flaky: "changes from run to run", skip: "could not run", "not-run": "was not run" };

/** Results as a short list of ranges, such as: 1.0.0 to 1.0.5 passes, gave true. */
export function inRanges(results) {
  const ranges = [];
  for (const { version, state, says } of results) {
    const last = ranges.at(-1);
    if (last?.state === state && last.says === says) Object.assign(last, { to: version, count: last.count + 1 });
    else ranges.push({ from: version, to: version, count: 1, state, says });
  }
  return ranges.map(({ from, to, count, state, says }) => ({
    releases: count === 1 ? from : `${from} to ${to}`,
    count,
    result: RESULT_WORDS[state],
    ...(state === "not-run" ? {} : { says }),
  }));
}

/** Say when a release gave the right text in the wrong type, which is easy to miss. */
export function typeHint(expected, outcome) {
  if (outcome?.kind !== "value" || kindOf(outcome.value) === kindOf(expected)) return "";
  const plain = (value) => (typeof value === "string" ? value : formatValue(value));
  return plain(outcome.value) === plain(expected) ? `The test expects ${kindOf(expected)}, and the package gives ${kindOf(outcome.value)}.` : "";
}

/** A sweep in the few lines an agent needs. */
export function reportSweep({ bug, expected, results, verdict, prereleases }) {
  const { status, firstBad, lastGood, fixedIn, stillBad, counts } = verdict;
  const { headline, detail } = tell(verdict);
  const hint = typeHint(expected, results.find((result) => result.state === "fail")?.outcome);
  return {
    package: bug.package,
    test: bug.test,
    expect: bug.expect,
    verdict: headline,
    detail,
    ...(hint ? { hint } : {}),
    status,
    firstBad,
    lastGood,
    fixedIn,
    stillBad,
    counts,
    releases: inRanges(results).slice(0, 60),
    ...(prereleases ? { prereleasesLeftOut: prereleases } : {}),
  };
}

/** What a rerun of a card came to, in one or two sentences. */
export function tellReplay({ comparison: { status, agree, differ, unsure, added }, after }) {
  const list = (items) => items.slice(0, 5).map((item) => item.version).join(", ") + (items.length > 5 ? " and more" : "");
  const newer = added.length === 1 ? ` ${added[0].version} is not on the card. It ${RESULT_WORDS[added[0].state]}.`
    : added.length ? ` ${added.length} releases are not on the card. With them, the verdict is: ${tell(after.verdict).headline}` : "";
  if (status === "differs") return { headline: "This card does not match what I see.", detail: `These releases changed sides: ${list(differ)}.${newer}` };
  if (status === "inconclusive") return { headline: "I cannot confirm this card here.", detail: `These releases could not be compared: ${list(unsure)}.${newer}` };
  return { headline: "Confirmed.", detail: `${agree === 1 ? "The one release that ran" : `All ${agree} releases that ran`} gave the same result as on the card.${unsure.length ? ` ${unsure.length} more could not be compared, and none of them decides the verdict.` : ""}${newer}` };
}
