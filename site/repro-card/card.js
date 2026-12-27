// A repro card: one bug, one test, and what every release answered.
//
// A card is a small JSON file. It holds the test, the expected value and each release's
// answer, and nothing else. Which releases pass and what the verdict is are worked out
// again when the card is opened, so a card cannot claim something its answers do not show.
//
// In a link the card sits after the #, which browsers never send to a server.

import { checkPackageName, compareVersions, parseVersion } from "./releases.js";
import { LONGEST_TEST } from "./runner.js";
import { judge, notRun, settle } from "./verdict.js";

export const FORMAT = "repro-card/1";
export const LONGEST_LINK = 8000;
const LARGEST_CARD = 1_000_000;
const MOST_RELEASES = 3000;

/** The verdicts that are worth passing on. The others have not shown a bug yet. */
const WORTH_A_CARD = new Set(["first-bad", "only-fixed", "every-release"]);

export const canMakeCard = (verdict) => WORTH_A_CARD.has(verdict?.status);

const text = (value, name, longest, { empty = false } = {}) => {
  if (typeof value !== "string" || (!empty && !value.trim())) throw new Error(`This card has no ${name}.`);
  if (value.length > longest) throw new Error(`The ${name} on this card is too long.`);
  return value;
};

/** Make a card from a finished sweep. */
export function makeCard({ title, package: name, test, expect, results, verdict, limitMs, made = new Date() }) {
  if (!canMakeCard(verdict)) throw new Error("There is no bug to put on a card yet. A card needs a test that fails in at least one release.");
  return {
    format: FORMAT,
    title: title?.trim() || `${name} gives the wrong answer`,
    package: name,
    test,
    expect,
    made: made.toISOString(),
    runs: Math.max(...results.map((result) => result.runs ?? 0)),
    limitMs,
    answers: Object.fromEntries(results.map((result) => [result.version, answerOf(result.outcome)])),
  };
}

/** An outcome from the sandbox in the short form a card keeps. A release that was not run is null. */
function answerOf(outcome) {
  switch (outcome?.kind) {
    case undefined: return null;
    case "value": return { value: outcome.value };
    case "threw": return { threw: outcome.name, message: outcome.message };
    case "timeout": return { timeoutMs: outcome.ms };
    case "missing": return { missing: outcome.names };
    case "needs": return { needs: outcome.name };
    default: return { notLoaded: outcome.message ?? "" };
  }
}

function outcomeOf(answer, version) {
  if (answer === null) return null;
  if (typeof answer === "object") {
    if ("value" in answer) return { kind: "value", value: answer.value };
    if (typeof answer.threw === "string") return { kind: "threw", name: answer.threw, message: String(answer.message ?? answer.threw).slice(0, 400) };
    if (Number.isFinite(answer.timeoutMs)) return { kind: "timeout", ms: answer.timeoutMs };
    if (Array.isArray(answer.missing)) return { kind: "missing", names: answer.missing.map(String).slice(0, 20) };
    if (typeof answer.needs === "string") return { kind: "needs", name: answer.needs.slice(0, 60) };
    if (typeof answer.notLoaded === "string") return { kind: "not-loaded", message: answer.notLoaded.slice(0, 400) };
  }
  throw new Error(`I cannot read what this card says about ${version}.`);
}

/**
 * Read a card that came from someone else. Everything in it is checked, and the results
 * and the verdict are worked out from its answers.
 *
 * Gives {card, results, verdict}, or throws with the reason in plain words.
 */
export function readCard(input) {
  let card = input;
  if (typeof input === "string") {
    if (input.length > LARGEST_CARD) throw new Error("This card is too large.");
    try {
      card = JSON.parse(input);
    } catch {
      throw new Error("This is not a repro card. A card is a JSON file.");
    }
  }
  if (!card || typeof card !== "object" || !String(card.format ?? "").startsWith("repro-card/")) throw new Error("This is not a repro card.");
  if (card.format !== FORMAT) throw new Error(`This card uses the format ${String(card.format).slice(0, 40)}, and I can only read ${FORMAT}.`);
  const clean = {
    format: FORMAT,
    title: text(card.title, "title", 200),
    package: checkPackageName(card.package),
    test: text(card.test, "test", LONGEST_TEST),
    expect: card.expect,
    made: Number.isNaN(Date.parse(card.made)) ? null : new Date(card.made).toISOString(),
    runs: Math.min(10, Math.max(1, Math.floor(Number(card.runs)) || 1)),
    limitMs: Math.min(10000, Math.max(100, Number(card.limitMs) || 2000)),
    answers: {},
  };
  if (clean.expect === undefined) throw new Error("This card does not say what the right answer is.");
  if (!card.answers || typeof card.answers !== "object" || Array.isArray(card.answers)) throw new Error("This card has no answers from any release.");
  const versions = Object.keys(card.answers);
  if (!versions.length) throw new Error("This card has no answers from any release.");
  if (versions.length > MOST_RELEASES) throw new Error("This card lists more releases than I can show.");
  for (const version of versions) if (!parseVersion(version)) throw new Error(`"${version.slice(0, 40)}" on this card is not a version.`);
  const results = versions.sort(compareVersions).map((version) => {
    const outcome = outcomeOf(card.answers[version], version);
    clean.answers[version] = answerOf(outcome);
    if (!outcome) return notRun(version);
    return { ...settle(version, [outcome], clean.expect), runs: clean.runs };
  });
  return { card: clean, results, verdict: judge(results) };
}

/** The card as a file someone can keep, attach to an issue or put in a repository. */
export const writeCard = (card) => `${JSON.stringify(card, null, 2)}\n`;

export const cardFileName = (card) => `${card.package.replace(/^@/, "").replaceAll("/", "-")}.repro-card.json`;

/** Pack a card into the text that follows #card= in a link. */
export async function packCard(card) {
  const bytes = await throughStream(new TextEncoder().encode(JSON.stringify(card)), new CompressionStream("deflate-raw"), Infinity);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function unpackCard(packed) {
  if (!/^[\w-]+$/.test(packed)) throw new Error("This link does not hold a whole card. It may have been cut off.");
  let json;
  try {
    const binary = atob(packed.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    json = new TextDecoder("utf-8", { fatal: true }).decode(await throughStream(bytes, new DecompressionStream("deflate-raw"), LARGEST_CARD));
  } catch (error) {
    if (error.message === "too large") throw new Error("This card is too large.");
    throw new Error("This link does not hold a whole card. It may have been cut off.");
  }
  return readCard(json);
}

/** A link that opens the card, or null when the card is too long to travel in one. */
export async function cardLink(card, page) {
  const link = new URL(page);
  link.hash = `card=${await packCard(card)}`;
  return link.href.length > LONGEST_LINK ? null : link.href;
}

/** Send bytes through a stream, and stop as soon as the result grows past the limit. */
async function throughStream(bytes, stream, limit) {
  const writer = stream.writable.getWriter();
  // The reader below reports the same error, so it only has to be caught here.
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks = [];
  let length = 0;
  for (let step = await reader.read(); !step.done; step = await reader.read()) {
    length += step.value.length;
    if (length > limit) {
      reader.cancel().catch(() => {});
      throw new Error("too large");
    }
    chunks.push(step.value);
  }
  const all = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

/**
 * Compare a fresh sweep with what a card says, release by release.
 *
 * Only pass and fail are compared. The exact error text differs between browsers, so it
 * does not count.
 *
 * status is one of:
 *   confirmed     no release changed sides, and the ones the verdict rests on ran again
 *   differs       at least one release passed before and fails now, or the other way around
 *   inconclusive  nothing changed sides, but a release the verdict rests on could not be compared
 *
 * added holds the releases that came out after the card was made.
 */
export function compareWithCard({ results: old, verdict }, fresh) {
  const now = new Map(fresh.map((result) => [result.version, result.state]));
  const known = new Set(old.map((result) => result.version));
  const decided = (state) => state === "pass" || state === "fail";
  const compared = { agree: [], differ: [], unsure: [] };
  for (const { version, state } of old) {
    const next = now.get(version) ?? "gone";
    if (state === "not-run") continue;
    if (!decided(state) && state === next) continue;
    const place = !decided(state) || !decided(next) ? "unsure" : state === next ? "agree" : "differ";
    compared[place].push({ version, before: state, now: next });
  }
  const { agree, differ, unsure } = compared;
  const restsOn = new Set([verdict.oldestBad, verdict.fixedIn, ...verdict.breaks.flatMap((one) => [one.lastGood, one.firstBad, one.fixedIn])]);
  const shaken = !agree.length || unsure.some(({ version }) => restsOn.has(version));
  return {
    status: differ.length ? "differs" : shaken ? "inconclusive" : "confirmed",
    agree: agree.length,
    differ,
    unsure,
    added: fresh.filter((result) => !known.has(result.version)).map(({ version, state }) => ({ version, state })),
  };
}
