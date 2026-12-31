// What this site can do, without a page: list releases, run a test on one release, sweep
// them all, read release notes and replay a card.
//
// The page, its own agents and the agents of other sites all come through here, so there
// is one set of rules for everyone.

import { cardLink, compareWithCard, makeCard, canMakeCard, readCard, unpackCard } from "../repro-card/card.js";
import { checkPackageName, checkVersion, compareVersions, fetchReleases, NotOnNpm, withinRange } from "../repro-card/releases.js";
import { ReproRunner } from "../repro-card/runner.js";
import { formatValue, kindOf, LONGEST_ANSWER, parseExpected } from "../repro-card/values.js";
import { tell } from "../repro-card/verdict.js";
import { readRepository, readUsage } from "./package-info.js";
import { readReleaseNotes } from "./release-notes.js";

export const CARD_PAGE = new URL("../card.html", import.meta.url).href;

/** Whether a link opens on this computer only, because that is where the site runs. */
export function isLocalAddress(link) {
  const { hostname, protocol } = new URL(link);
  return protocol === "file:" || /^(?:localhost|.*\.localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(hostname);
}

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

  /**
   * What an agent needs to know before it writes a test. problem says why the exports are not
   * known, when the newest release cannot be loaded.
   */
  async listReleases({ package: packageName }, { signal } = {}) {
    const releases = await unlessStopped(this.releasesOf(packageName), signal);
    let problem = "";
    const [exports, usage, repository] = await Promise.all([
      this.#runner.exports(releases.name, releases.latest, { signal }).catch((error) => {
        problem = error.message;
        return [];
      }),
      readUsage(releases.name, releases.latest, { signal }).catch(() => ""),
      this.repositoryOf(releases.name).catch(() => null),
    ]);
    return { ...releases, exports, problem, usage, repository: repository && `${repository.owner}/${repository.repo}` };
  }

  /** Run a test on one release. The newest one, unless a version is given. */
  async runCase({ package: packageName, version, test, expect }, { signal } = {}) {
    const expected = readExpected(expect);
    const named = version && checkVersion(version);
    const { name, latest } = await unlessStopped(this.releasesOf(packageName), signal);
    const testError = await this.#runner.compile(test, { signal });
    if (testError) throw new Error(`The test cannot be read as JavaScript. ${testError}`);
    const result = await this.#runner.check({ package: name, version: named || latest, test, expect: expected }, { signal });
    return { package: name, expected, ...result };
  }

  /**
   * Run a test on every release and judge the answers.
   *
   * It throws, with a reason in plain words, when it cannot start. From onStart(sweep) on it
   * runs, and onResult(result) is called after each release. Gives {bug, expected, versions,
   * latest, prereleases, results, verdict, limitMs, made}.
   */
  async sweep(bug, { signal, onStart, onResult } = {}) {
    const { package: packageName, test, expect, from = "", to = "" } = bug;
    const expected = readExpected(expect);
    const [first, last] = [from && checkVersion(from), to && checkVersion(to)];
    if (first && last && compareVersions(first, last) > 0) throw new Error(`${first} comes after ${last}. Swap the two versions.`);
    const { name, versions: all, latest, prereleases } = await unlessStopped(this.releasesOf(packageName), signal);
    const versions = withinRange(all, first, last);
    if (versions.length < 2) throw new Error(versions.length ? `Only ${versions[0]} is left to run. It takes at least two releases to find a change.` : "No release falls between those two versions.");
    const start = { bug: { ...bug, package: name }, expected, versions, latest, prereleases };
    const { results, verdict } = await this.#runner.sweep({ package: name, versions, test, expect: expected }, { signal, onResult, onStart: () => onStart?.(start) });
    return { ...start, results, verdict, limitMs: this.#runner.runLimit, made: new Date() };
  }

  /** The maintainers' notes for one release. */
  readNotes({ package: packageName, version }) {
    const [name, number] = [checkPackageName(packageName), checkVersion(version)];
    return remember(this.#notes, `${name}@${number}`, () => readReleaseNotes(name, number));
  }

  /** The GitHub repository of a package, or null when it names none. A verdict waits for this, but not for long. */
  async repositoryOf(packageName) {
    const { name, latest } = await this.releasesOf(packageName);
    return remember(this.#repositories, name, () => readRepository(name, latest, { signal: AbortSignal.timeout(10000) }));
  }

  /**
   * Run someone else's card again, on every release there is today.
   *
   * Gives {card, before, after, comparison}: what the card says and what happened here.
   */
  async replay(input, { signal, onStart, onResult } = {}) {
    const { card, ...before } = await openCard(input);
    const { versions: all } = await unlessStopped(this.releasesOf(card.package), signal);
    // A card made from part of the releases is rerun on the same part, and on what came after.
    const versions = withinRange(all, before.results[0].version, "");
    if (!versions.some((version) => Object.hasOwn(card.answers, version))) throw new NotOnNpm("npm has none of the releases on this card any more.");
    // When there are too many to run them all, the ones on the card have to be among those that do.
    const first = [...new Set([versions[0], ...versions.filter((version) => card.answers[version]), versions.at(-1)])];
    // Twice is enough to see whether an answer repeats, whatever number the card asks for.
    const after = await this.#runner.sweep({ package: card.package, versions, first, test: card.test, expect: card.expect, limitMs: card.limitMs }, { signal, onResult, onStart: () => onStart?.({ package: card.package, versions }) });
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

/** Wait for something that goes on by itself, such as a shared download, until told to stop. */
async function unlessStopped(answer, signal) {
  if (!signal) return answer;
  signal.throwIfAborted();
  let stop;
  const stopped = new Promise((_, reject) => {
    stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
  });
  return Promise.race([answer, stopped]).finally(() => signal.removeEventListener("abort", stop));
}

function readExpected(expect) {
  if (typeof expect !== "string" || !expect.trim()) throw new Error("Say what the right answer is.");
  if (expect.length > LONGEST_ANSWER) throw new Error(`The right answer is ${expect.length} characters long. The limit is ${LONGEST_ANSWER}.`);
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

/**
 * Results as a short list of ranges, such as: 1.0.0 to 1.0.5 passes, gave true. A release that
 * was left out makes no gap in a range. ran counts the ones that did run.
 */
export function inRanges(results) {
  const ranges = [];
  for (const { version, state, says } of results) {
    if (state === "not-run") continue;
    const last = ranges.at(-1);
    if (last?.state === state && last.says === says) Object.assign(last, { to: version, ran: last.ran + 1 });
    else ranges.push({ from: version, to: version, ran: 1, state, says });
  }
  return ranges.map(({ from, to, ran, state, says }) => ({ releases: from === to ? from : `${from} to ${to}`, ran, result: RESULT_WORDS[state], says }));
}

/**
 * The ranges that tell the story, when there are more than fit: the two sides of every
 * change, then the first, the last and what else there is room for. cut is how many are gone.
 */
export function mainRanges(results, most) {
  const ranges = inRanges(results);
  if (ranges.length <= most) return { ranges, cut: 0 };
  const sides = ranges.flatMap((range, index) => (index && range.result !== ranges[index - 1].result ? [index, index - 1] : []));
  const keep = new Set([...new Set([...sides, 0, ranges.length - 1, ...ranges.keys()])].slice(0, most));
  return { ranges: ranges.filter((_, index) => keep.has(index)), cut: ranges.length - most };
}

/** Say when a release gave the right text in the wrong type, which is easy to miss. */
export function typeHint(expected, outcome) {
  if (outcome?.kind !== "value" || kindOf(outcome.value) === kindOf(expected)) return "";
  const plain = (value) => (typeof value === "string" ? value : formatValue(value));
  return plain(outcome.value) === plain(expected) ? `The test expects ${kindOf(expected)}, and the package gives ${kindOf(outcome.value)}.` : "";
}

/** The ranges of a sweep the way an agent gets them. A result may hold 64 KB, so not all of them. */
export function rangesForAgent(results) {
  const { ranges, cut } = mainRanges(results, 40);
  return { releases: ranges, ...(cut ? { rangesLeftOut: cut } : {}) };
}

/** A sweep in the few lines an agent needs. */
export function reportSweep({ bug, expected, results, verdict, latest, prereleases }) {
  const { status, firstBad, lastGood, fixedIn, stillBad, newestRun, counts } = verdict;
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
    newestThatRan: newestRun,
    newestOnNpm: latest,
    counts,
    ...rangesForAgent(results),
    ...(prereleases ? { prereleasesLeftOut: prereleases } : {}),
  };
}

/** What a rerun of a card came to, in one or two sentences. */
export function tellReplay({ before, after, comparison: { status, agree, differ, unsure, added, now } }) {
  const list = (items) => items.slice(0, 5).map((item) => item.version).join(", ") + (items.length > 5 ? " and more" : "");
  const newer = added.length === 1 ? ` ${added[0].version} is not on the card. It ${RESULT_WORDS[added[0].state]}.`
    : added.length ? ` ${added.length} releases are not on the card. With them, the verdict is: ${tell(after.verdict).headline}` : "";
  const both = `The card says: ${tell(before.verdict).headline} Here it comes out as: ${tell(now).headline}`;
  if (status === "differs") return { headline: "This card does not match what I see.", detail: `${differ.length ? `These releases changed sides: ${list(differ)}.` : both}${newer}` };
  if (status === "inconclusive") return { headline: "I cannot confirm this card here.", detail: `${unsure.length ? `These releases could not be compared: ${list(unsure)}.` : both}${newer}` };
  return { headline: "Confirmed.", detail: `${agree === 1 ? "The one release that ran" : `All ${agree} releases that ran`} gave the same result as on the card.${unsure.length ? ` ${unsure.length} more could not be compared, and the verdict does not rest on ${unsure.length === 1 ? "it" : "them"}.` : ""}${newer}` };
}
