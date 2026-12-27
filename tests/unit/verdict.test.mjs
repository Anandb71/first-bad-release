import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, notRun, settle, tell } from "../../site/repro-card/verdict.js";

const value = (data) => ({ kind: "value", value: data });
const threw = (name, message = "it broke") => ({ kind: "threw", name, message: `${name}: ${message}` });
const notLoaded = (message = "jsDelivr has no such release.") => ({ kind: "not-loaded", message });
const missing = (...names) => ({ kind: "missing", names });
const UNDEFINED = { $undefined: true };

/** Judge a sweep written as {version: outcome}, or {version: [first run, second run]}. */
const sweep = (releases, expect = true) => judge(Object.entries(releases).map(([version, outcome]) => {
  if (outcome === null) return notRun(version);
  const outcomes = Array.isArray(outcome) ? outcome : [outcome, outcome];
  return settle(version, outcomes, expect);
}));

test("names the first bad release, the last good one and the fix", () => {
  const verdict = sweep({ "1.0.5": value(true), "2.0.0": threw("SyntaxError"), "3.0.0": value(true), "4.0.0": value(true) });
  assert.equal(verdict.status, "first-bad");
  assert.deepEqual([verdict.lastGood, verdict.firstBad, verdict.fixedIn, verdict.stillBad], ["1.0.5", "2.0.0", "3.0.0", false]);
  assert.equal(tell(verdict).headline, "2.0.0 broke it. 3.0.0 fixed it.");
});

test("says when the newest release is still broken", () => {
  const verdict = sweep({ "7.1.1": value("1000 kB"), "7.1.2": value("1 MB"), "7.2.0": value("1 MB") }, "1000 kB");
  assert.deepEqual([verdict.firstBad, verdict.fixedIn, verdict.stillBad], ["7.1.2", null, true]);
  assert.equal(tell(verdict).headline, "7.1.2 broke it. It is still broken in 7.2.0.");
  assert.equal(tell(sweep({ "1.0.0": value(true), "1.0.1": value(false) })).headline, "1.0.1 broke it. That is the newest release.");
});

test("a test that cannot be read as code gets no release named", () => {
  const verdict = judge([], { testError: "SyntaxError: Unexpected token ')'" });
  assert.equal(verdict.status, "broken-test");
  assert.equal(verdict.firstBad, null);
  assert.match(tell(verdict).headline, /cannot be read as JavaScript/);
  assert.match(tell(verdict).detail, /Unexpected token/);
});

test("a test that throws in every release never gave an answer", () => {
  const verdict = sweep({ "1.0.0": threw("ReferenceError", "x is not defined"), "2.0.0": threw("ReferenceError", "x is not defined") });
  assert.equal(verdict.status, "broken-test");
  assert.match(tell(verdict).detail, /threw ReferenceError: x is not defined\./);
});

test("a test that forgets to return is told so", () => {
  const verdict = sweep({ "1.0.0": value(UNDEFINED), "2.0.0": value(UNDEFINED) });
  assert.equal(verdict.status, "broken-test");
  assert.match(tell(verdict).detail, /has to return the value/);
});

test("undefined can still be the right answer", () => {
  const verdict = sweep({ "1.0.0": value(UNDEFINED), "2.0.0": value(null) }, UNDEFINED);
  assert.equal(verdict.firstBad, "2.0.0");
});

test("a bug in every release names none of them", () => {
  const verdict = sweep({ "1.0.0": value(false), "2.0.0": value(false), "3.0.0": threw("TypeError") });
  assert.equal(verdict.status, "every-release");
  assert.equal(verdict.firstBad, null);
  assert.match(tell(verdict).headline, /Every release fails/);
});

test("a bug in no release names none of them", () => {
  const verdict = sweep({ "1.0.0": value(true), "2.0.0": value(true) });
  assert.equal(verdict.status, "no-release");
  assert.equal(verdict.firstBad, null);
  assert.match(tell(verdict).headline, /No release fails/);
});

test("one release that changes its answer spoils the whole verdict", () => {
  const verdict = sweep({ "1.0.0": value(true), "2.0.0": [value(false), value(true)], "3.0.0": value(false) });
  assert.equal(verdict.status, "flaky");
  assert.equal(verdict.firstBad, null);
  assert.match(tell(verdict).detail, /2\.0\.0 gave false, then gave true\./);
});

test("two wrong answers that differ are flaky too, and an error text that differs is not", () => {
  assert.equal(settle("1.0.0", [value(1), value(2)], 3).state, "flaky");
  assert.equal(settle("1.0.0", [threw("TypeError", "id 1"), threw("TypeError", "id 2")], 3).state, "fail");
  assert.equal(settle("1.0.0", [threw("TypeError"), threw("RangeError")], 3).state, "flaky");
});

test("a release that does not load is skipped, not blamed", () => {
  const verdict = sweep({ "1.0.0": value(true), "2.0.0": value(true), "2.1.0": notLoaded(), "3.0.0": value(false) });
  assert.equal(verdict.firstBad, "3.0.0");
  assert.equal(verdict.counts.skip, 1);
  assert.deepEqual(verdict.breaks[0].unsure, ["2.1.0"]);
  assert.match(tell(verdict).detail, /2\.1\.0 could not run, so the break may have come there\./);
});

test("a skipped release away from the change raises no doubt", () => {
  const verdict = sweep({ "0.9.0": notLoaded(), "1.0.0": value(true), "2.0.0": value(false), "2.1.0": notLoaded(), "2.2.0": value(false) });
  assert.deepEqual([verdict.breaks[0].unsure, verdict.breaks[0].unsureFix], [[], []]);
  assert.equal(tell(verdict).detail, "1.0.0 is the last good release before it.");
});

test("says so when nothing could run", () => {
  const verdict = sweep({ "1.0.0": notLoaded(), "2.0.0": { kind: "needs", name: "document" } });
  assert.equal(verdict.status, "nothing-ran");
  assert.match(tell(verdict).headline, /No release could run/);
});

test("an export that some releases lack is a skip, and one that all lack is a mistake in the test", () => {
  assert.equal(sweep({ "1.0.0": missing("parse"), "2.0.0": value(true), "3.0.0": value(false) }).firstBad, "3.0.0");
  const verdict = sweep({ "1.0.0": missing("prase"), "2.0.0": missing("prase") });
  assert.equal(verdict.status, "broken-test");
  assert.match(tell(verdict).detail, /has no export called prase\./);
});

test("a test that never finishes counts as a failure", () => {
  const verdict = sweep({ "1.0.0": value(true), "1.0.1": { kind: "timeout", ms: 2000 } });
  assert.equal(verdict.firstBad, "1.0.1");
});

test("lists every break when a bug came back", () => {
  const verdict = sweep({ "1.0.0": value(true), "2.0.0": value(false), "2.0.1": value(true), "3.0.0": value(false), "3.1.0": value(false) });
  assert.equal(verdict.breaks.length, 2);
  const { headline, detail } = tell(verdict);
  assert.equal(headline, "It broke 2 times. It is still broken in 3.1.0.");
  assert.equal(detail, "2.0.0 broke it until 2.0.1 and 3.0.0 broke it again.");
});

test("a bug that was there from the start is a fix, not a break", () => {
  const verdict = sweep({ "1.0.0": value(false), "1.1.0": value(false), "2.0.0": value(true) });
  assert.deepEqual([verdict.status, verdict.firstBad, verdict.oldestBad, verdict.fixedIn], ["only-fixed", null, "1.0.0", "2.0.0"]);
  assert.equal(tell(verdict).headline, "2.0.0 fixed it.");
});

test("an early bug does not hide a later break", () => {
  const verdict = sweep({ "0.1.0": value(false), "1.0.0": value(true), "2.0.0": value(false) });
  assert.deepEqual([verdict.status, verdict.firstBad, verdict.oldestBad], ["first-bad", "2.0.0", "0.1.0"]);
  assert.match(tell(verdict).detail, /also bad early on, starting with 0\.1\.0/);
});

test("says how many releases were left out", () => {
  const verdict = sweep({ "1.0.0": value(true), "1.0.1": null, "1.0.2": value(true), "2.0.0": value(false) });
  assert.match(tell(verdict).detail, / I left out 1 release whose tested neighbours gave the same result\.$/);
});
