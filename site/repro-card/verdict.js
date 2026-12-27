// Plain code that decides. No model is involved here.
//
// A verdict needs three things: at least one release passes, at least one fails, and every
// release gives the same answer each time it runs. Anything short of that gets a verdict
// that says what is missing instead of naming a release.
//
// A verdict speaks only of releases that ran. When one that did not run could change it, the
// verdict says which.

import { RUN_ALL_UP_TO } from "./plan.js";
import { canonical, formatValue, isUndefined, sameValue } from "./values.js";

/** An answer is said up to this length. The outcome itself, and so a card, keeps all of it. */
const LONGEST_SAID = 300;

/** Say what one run came to, such as: gave "1 MB", or: threw TypeError: Expected a string. */
export function sayOutcome(outcome) {
  const said = sayInFull(outcome);
  return said.length > LONGEST_SAID ? `${said.slice(0, LONGEST_SAID)}…` : said;
}

function sayInFull(outcome) {
  switch (outcome?.kind) {
    case undefined: return "was not run";
    case "value": return `gave ${formatValue(outcome.value)}`;
    case "threw": return `threw ${outcome.message}`;
    case "timeout": return `did not finish within ${outcome.ms / 1000} seconds`;
    case "missing": return `has no export called ${outcome.names.join(" or ")}`;
    case "needs": return `needs ${outcome.name}, which a browser worker does not have`;
    default: return `could not be loaded. ${outcome.message}`;
  }
}

/**
 * What one run says about a release.
 *
 * mark is what has to repeat. For a thrown error that is its name, since messages can hold
 * a time or an id.
 */
function read(outcome, expect) {
  switch (outcome.kind) {
    case "value": return { state: sameValue(outcome.value, expect) ? "pass" : "fail", mark: canonical(outcome.value) };
    case "threw": return { state: "fail", mark: `threw ${outcome.name}` };
    case "timeout": return { state: "fail", mark: "timeout" };
    default: return { state: "skip", mark: outcome.kind };
  }
}

/** Whether a run gave a real answer, right or wrong. */
const answered = (result) => result.outcome?.kind === "value" && !isUndefined(result.outcome.value);

/**
 * Turn the runs of one release into one result.
 *
 * state is pass, fail, skip (it could not run) or flaky (the runs did not agree). outcome is
 * the run that decided it, as it came from the sandbox.
 */
export function settle(version, outcomes, expect) {
  const runs = outcomes.map((outcome) => ({ outcome, ...read(outcome, expect) }));
  const skipped = runs.find((run) => run.state === "skip");
  const { outcome, state } = skipped ?? runs[0];
  const result = { version, state, says: sayOutcome(outcome), runs: runs.length, outcome };
  if (skipped || runs.every((run) => run.mark === runs[0].mark)) return result;
  return { ...result, state: "flaky", says: [...new Set(runs.map((run) => sayOutcome(run.outcome)))].join(", then ") };
}

/** The result of a release that was left out. */
export const notRun = (version) => ({ version, state: "not-run", says: "was not run", runs: 0, outcome: null });

/** The releases in a list of results with one of the given states. */
const having = (results, ...states) => results.filter((result) => states.includes(result.state));

/**
 * Judge a whole sweep.
 *
 * results: one entry per release, oldest first, from settle() or notRun().
 * testError: why the test could not even be read as code, if so.
 *
 * status is one of:
 *   first-bad      a release passed and a later one failed
 *   only-fixed     the oldest releases failed and a later one fixed it for good
 *   every-release  every release answered, and none gave the expected value
 *   no-release     every release that ran gave the expected value
 *   flaky          a release gave different answers to the same test
 *   broken-test    the test cannot be read, or never gave an answer in any release
 *   nothing-ran    no release could be loaded and run
 */
export function judge(results, { testError = "" } = {}) {
  const passed = having(results, "pass");
  const failed = having(results, "fail");
  const flaky = having(results, "flaky");
  const skipped = having(results, "skip");
  const leftOut = quietGaps(results);
  const verdict = {
    status: "",
    firstBad: null,
    lastGood: null,
    fixedIn: null,
    breaks: [],
    // A bug that was there from the start: where it was first seen, and what fixed it.
    oldestBad: null,
    firstFix: null,
    stillBad: false,
    newestRun: null,
    // What most releases came to, and one that did when others came to something else.
    why: "",
    example: "",
    // Left out, and nobody needs them: the releases that ran on both sides came out the same.
    leftOut: leftOut.length,
    // Everything else that did not run. The answer may be in there.
    untested: having(results, "skip", "not-run").map((result) => result.version).filter((version) => !leftOut.includes(version)),
    // The part of those that came out after the newest release that ran.
    newer: [],
    counts: {
      pass: passed.length,
      fail: failed.length,
      flaky: flaky.length,
      skip: skipped.length,
      notRun: having(results, "not-run").length,
    },
  };
  if (testError) return { ...verdict, status: "broken-test", why: testError };
  const ran = having(results, "pass", "fail", "flaky");
  if (!ran.length) {
    // An export that no release has is a mistake in the test, not a package that cannot run.
    const status = skipped.length && skipped.every((result) => result.outcome.kind === "missing") ? "broken-test" : "nothing-ran";
    return { ...verdict, status, ...mostCommon(skipped) };
  }
  verdict.newestRun = ran.at(-1).version;
  verdict.stillBad = ran.at(-1).state === "fail";
  if (flaky.length) {
    return { ...verdict, status: "flaky", why: `${flaky[0].version} ${flaky[0].says}` };
  }
  if (!failed.length) return { ...verdict, status: "no-release" };
  if (!passed.length) return { ...verdict, status: failed.some(answered) ? "every-release" : "broken-test", ...mostCommon(failed) };

  const { breaks, oldestBad, firstFix, newer } = walk(results);
  if (!breaks.length) return { ...verdict, status: "only-fixed", oldestBad, firstFix, fixedIn: firstFix.fixedIn, newer };
  const [first] = breaks;
  return {
    ...verdict,
    status: "first-bad",
    firstBad: first.firstBad,
    lastGood: first.lastGood,
    fixedIn: first.fixedIn,
    breaks,
    oldestBad,
    firstFix,
    newer,
  };
}

/** The releases left out between two that ran and came out the same. */
function quietGaps(results) {
  const quiet = [];
  let gap = [];
  let last = "";
  for (const { version, state } of results) {
    if (state === "not-run") {
      gap.push(version);
      continue;
    }
    if (state === last) quiet.push(...gap);
    gap = [];
    last = state;
  }
  return quiet;
}

/**
 * Walk the releases from old to new and write down every change from good to bad and back.
 * Releases that did not run between two different answers are kept as unsure, since the
 * change may have come in one of them.
 */
function walk(results) {
  const breaks = [];
  let good = null;
  let open = null;
  let oldestBad = null;
  let lastBad = null;
  let firstFix = null;
  let unsure = [];
  for (const { version, state } of results) {
    if (state !== "pass" && state !== "fail") {
      unsure.push(version);
      continue;
    }
    if (state === "pass") {
      if (open) Object.assign(open, { fixedIn: version, unsureFix: unsure });
      else if (!good && oldestBad) firstFix = { lastBad, fixedIn: version, unsureFix: unsure };
      open = null;
      good = version;
    } else if (open) {
      open.lastBad = version;
    } else if (good) {
      open = { lastGood: good, firstBad: version, lastBad: version, fixedIn: null, unsure, unsureFix: [] };
      breaks.push(open);
    } else {
      oldestBad ??= version;
      lastBad = version;
    }
    unsure = [];
  }
  return { breaks, oldestBad, firstFix, newer: unsure };
}

/** What most of these results say, as {why, example}. */
function mostCommon(results) {
  const saying = new Map();
  for (const { version, says } of results) saying.set(says, [...(saying.get(says) ?? []), version]);
  const [why = "", versions = []] = [...saying].sort((left, right) => right[1].length - left[1].length)[0] ?? [];
  return { why, example: saying.size > 1 ? versions[0] : "" };
}

const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

const named = (versions) => (versions.length > 3 ? `${versions.length} releases from ${versions[0]} to ${versions.at(-1)}` : list(versions));

const ended = (sentence) => (/[.!?…]$/.test(sentence) ? sentence : `${sentence}.`);

/** Say a verdict in plain sentences: {headline, detail}. */
export function tell(verdict) {
  const { headline, detail } = tellStatus(verdict);
  const { leftOut } = verdict;
  if (!leftOut) return { headline, detail };
  return { headline, detail: `${detail} I left out ${leftOut === 1 ? "1 release" : `${leftOut} releases`} whose tested neighbours gave the same result. A range of at most ${RUN_ALL_UP_TO} releases is run in full.` };
}

function tellStatus(verdict) {
  const { status, why, example, untested } = verdict;
  switch (status) {
    case "first-bad": return tellBreaks(verdict);
    case "only-fixed":
      return {
        headline: `${verdict.fixedIn} fixed it.`,
        detail: `No release that ran broke it. It was already bad in ${verdict.oldestBad}, the oldest one that ran.${doubtFix(verdict.firstFix)}${sayNewer(verdict)}`,
      };
    case "every-release":
      return {
        headline: "Every release that ran fails this test.",
        detail: `${example ? `${example}, for one,` : "Each of them"} ${ended(why)} Either it never worked this way in these releases, or the expected value is wrong.${untested.length ? ` ${named(untested)} did not run, so it may have worked there.` : ""}`,
      };
    case "no-release":
      return {
        headline: "No release that ran fails this test.",
        detail: `They all gave the expected answer, so this test does not show the bug. The cause may be in your own code, in another package, or in something a browser does not have.${untested.length ? ` ${named(untested)} did not run, so it may also be there.` : ""}`,
      };
    case "flaky":
      return {
        headline: "The answer changes from run to run.",
        detail: `${ended(why)} A test that does not repeat proves nothing, so I name no release.`,
      };
    case "broken-test": return tellBroken(verdict);
    default:
      return { headline: "No release could run here.", detail: `${why ? `${example ? `${example}, for one,` : "Each of them"} ${ended(why)} ` : ""}I can only run packages that work in a browser worker, without a page and without Node.` };
  }
}

function tellBreaks({ breaks, newestRun, oldestBad, firstFix, ...verdict }) {
  const last = breaks.at(-1);
  const doubts = breaks.map((one) => doubt(one.unsure, `the break seen in ${one.firstBad}`) + doubtFix(one)).join("");
  const early = firstFix ? ` It was also bad early on, from ${oldestBad} until ${firstFix.fixedIn} fixed it.${doubtFix(firstFix)}` : "";
  const rest = `${doubts}${sayNewer(verdict)}${early}`;
  if (breaks.length === 1) {
    return {
      headline: `${last.firstBad} broke it. ${last.fixedIn ? `${last.fixedIn} fixed it.` : newestRun === last.firstBad ? "That is the newest release that ran." : `It is still broken in ${newestRun}.`}`,
      detail: `${last.lastGood} is the last good release before it.${rest}`,
    };
  }
  return {
    headline: `It broke ${breaks.length} times. ${last.fixedIn ? `${last.fixedIn} is good again.` : `It is still broken in ${newestRun}.`}`,
    detail: `${list(breaks.map((one) => (one.fixedIn ? `${one.firstBad} broke it until ${one.fixedIn}` : `${one.firstBad} broke it again`)))}.${rest}`,
  };
}

const doubt = (versions, what) => (versions.length ? ` ${named(versions)} did not run, so ${what} may have come there.` : "");

const doubtFix = ({ fixedIn, unsureFix }) => doubt(unsureFix, `the fix seen in ${fixedIn}`);

const sayNewer = ({ newer }) => (newer.length ? ` ${named(newer)} came later and did not run.` : "");

function tellBroken({ why, example, counts }) {
  if (why === "gave undefined") return { headline: "The test gives nothing back.", detail: `${example || "Each release that ran"} gave undefined. A test has to return the value to compare.` };
  if (counts.fail) return { headline: "The test never gives an answer.", detail: `${example ? `${example}, for one,` : "Each release that ran"} ${ended(why)} If that is the bug, every release that ran has it. If not, the test needs fixing.` };
  if (counts.skip) return { headline: "The test asks for an export that is not there.", detail: example ? `${example}, for one, ${ended(why)}` : `None of these releases ${ended(why.replace("has no", "has an"))}` };
  return { headline: "The test cannot be read as JavaScript.", detail: ended(why) };
}
