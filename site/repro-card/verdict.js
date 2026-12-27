// Plain code that decides. No model is involved here.
//
// A verdict needs three things: at least one release passes, at least one fails, and every
// release gives the same answer each time it runs. Anything short of that gets a verdict
// that says what is missing instead of naming a release.

import { canonical, formatValue, isUndefined, sameValue } from "./values.js";

/** Say what one run came to, such as: gave "1 MB", or: threw TypeError: Expected a string. */
export function sayOutcome(outcome) {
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

/** The result of a release that was left out, because its neighbours already gave the answer. */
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
  const verdict = {
    status: "",
    firstBad: null,
    lastGood: null,
    fixedIn: null,
    breaks: [],
    oldestBad: null,
    stillBad: false,
    newestRun: null,
    why: "",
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
    return { ...verdict, status, why: mostCommon(skipped.map((result) => result.says)) };
  }
  verdict.newestRun = ran.at(-1).version;
  verdict.stillBad = ran.at(-1).state === "fail";
  if (flaky.length) {
    return { ...verdict, status: "flaky", why: `${flaky[0].version} ${flaky[0].says}` };
  }
  if (!failed.length) return { ...verdict, status: "no-release" };
  if (!passed.length) return { ...verdict, status: failed.some(answered) ? "every-release" : "broken-test", why: mostCommon(failed.map((result) => result.says)) };

  const { breaks, oldestBad, firstFix } = walk(results);
  if (!breaks.length) return { ...verdict, status: "only-fixed", oldestBad, fixedIn: firstFix.version, unsure: firstFix.unsure };
  const [first] = breaks;
  return {
    ...verdict,
    status: "first-bad",
    firstBad: first.firstBad,
    lastGood: first.lastGood,
    fixedIn: first.fixedIn,
    breaks,
    oldestBad,
  };
}

/**
 * Walk the releases from old to new and write down every change from good to bad and back.
 * Releases that could not run between two different answers are kept as unsure, since the
 * change may have come in one of them.
 */
function walk(results) {
  const breaks = [];
  let good = null;
  let open = null;
  let oldestBad = null;
  let firstFix = null;
  let unsure = [];
  for (const { version, state } of results) {
    if (state === "skip") unsure.push(version);
    if (state !== "pass" && state !== "fail") continue;
    if (state === "pass") {
      if (open) Object.assign(open, { fixedIn: version, unsureFix: unsure });
      else if (!good && oldestBad) firstFix = { version, unsure };
      open = null;
      good = version;
    } else if (open) {
      open.lastBad = version;
    } else if (good) {
      open = { lastGood: good, firstBad: version, lastBad: version, fixedIn: null, unsure, unsureFix: [] };
      breaks.push(open);
    } else {
      oldestBad ??= version;
    }
    unsure = [];
  }
  return { breaks, oldestBad, firstFix };
}

function mostCommon(texts) {
  const counts = new Map();
  for (const text of texts) counts.set(text, (counts.get(text) ?? 0) + 1);
  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0] ?? "";
}

const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Say a verdict in plain sentences: {headline, detail}. */
export function tell(verdict) {
  const { headline, detail } = tellStatus(verdict);
  const { notRun: left } = verdict.counts;
  return { headline, detail: left ? `${detail} I left out ${left === 1 ? "1 release" : `${left} releases`} whose tested neighbours gave the same result.` : detail };
}

function tellStatus(verdict) {
  const { status, breaks, why, newestRun } = verdict;
  switch (status) {
    case "first-bad": return tellBreaks(verdict);
    case "only-fixed":
      return {
        headline: `${verdict.fixedIn} fixed it.`,
        detail: `No release broke it, as far back as I could run. It was already bad in ${verdict.oldestBad}, the oldest release that ran.${unsureText(verdict.unsure, "the fix")}`,
      };
    case "every-release":
      return {
        headline: "Every release fails this test.",
        detail: `The usual run ${why}. Either it never worked this way, or the expected value is wrong.`,
      };
    case "no-release":
      return {
        headline: "No release fails this test.",
        detail: "Every release that ran gave the expected answer, so this test does not show the bug. The cause may be in your own code, in another package, or in something a browser does not have.",
      };
    case "flaky":
      return {
        headline: "The answer changes from run to run.",
        detail: `${why}. A test that does not repeat proves nothing, so I name no release.`,
      };
    case "broken-test": return tellBroken(verdict);
    default:
      return { headline: "No release could run here.", detail: `${why ? `The usual release ${ended(why)} ` : ""}I can only run packages that work in a browser worker, without a page and without Node.` };
  }

  function tellBreaks({ oldestBad }) {
    const [first] = breaks;
    const early = oldestBad ? ` It was also bad early on, starting with ${oldestBad}.` : "";
    if (breaks.length === 1) {
      return {
        headline: `${first.firstBad} broke it. ${first.fixedIn ? `${first.fixedIn} fixed it.` : newestRun === first.firstBad ? "That is the newest release." : `It is still broken in ${newestRun}.`}`,
        detail: `${first.lastGood} is the last good release before it.${unsureText(first.unsure, "the break")}${unsureText(first.unsureFix, "the fix")}${early}`,
      };
    }
    return {
      headline: `It broke ${breaks.length} times. ${breaks.at(-1).fixedIn ? `${breaks.at(-1).fixedIn} is good again.` : `It is still broken in ${newestRun}.`}`,
      detail: `${list(breaks.map((one) => (one.fixedIn ? `${one.firstBad} broke it until ${one.fixedIn}` : `${one.firstBad} broke it again`)))}.${early}`,
    };
  }
}

const ended = (sentence) => (/[.!?]$/.test(sentence) ? sentence : `${sentence}.`);

function tellBroken({ why, counts }) {
  if (why === "gave undefined") return { headline: "The test gives nothing back.", detail: "It gave undefined in every release that ran. A test has to return the value to compare." };
  if (counts.fail) return { headline: "The test never gives an answer.", detail: `The usual run ${ended(why)} If that is the bug, it has always been there. If not, the test needs fixing.` };
  if (counts.skip) return { headline: "The test asks for something no release has.", detail: `The usual release ${ended(why)}` };
  return { headline: "The test cannot be read as JavaScript.", detail: ended(why) };
}

function unsureText(versions, what) {
  if (!versions?.length) return "";
  const shown = versions.length > 4 ? `${versions[0]} to ${versions.at(-1)}` : list(versions);
  return ` ${shown} could not run, so ${what} may have come there.`;
}
