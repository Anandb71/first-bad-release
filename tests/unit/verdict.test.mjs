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
  assert.equal(tell(sweep({ "1.0.0": value(true), "1.0.1": value(false) })).headline, "1.0.1 broke it. That is the newest release that ran.");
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
  assert.equal(tell(verdict).headline, "Every release that ran fails this test.");
});

test("a bug in no release names none of them", () => {
  const verdict = sweep({ "1.0.0": value(true), "2.0.0": value(true) });
  assert.equal(verdict.status, "no-release");
  assert.equal(verdict.firstBad, null);
  assert.equal(tell(verdict).headline, "No release that ran fails this test.");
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
  assert.match(tell(verdict).detail, /2\.1\.0 did not run, so the break seen in 3\.0\.0 may have come there\./);
});

test("a skipped release away from the change raises no doubt", () => {
  const verdict = sweep({ "0.9.0": notLoaded(), "1.0.0": value(true), "2.0.0": value(false), "2.1.0": notLoaded(), "2.2.0": value(false) });
  assert.deepEqual([verdict.breaks[0].unsure, verdict.breaks[0].unsureFix, verdict.newer], [[], [], []]);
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
  assert.equal(tell(verdict).detail, "None of these releases has an export called prase.");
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
  assert.match(tell(verdict).detail, / It was also bad early on, from 0\.1\.0 until 1\.0\.0 fixed it\.$/);
});

test("says how many releases were left out", () => {
  const verdict = sweep({ "1.0.0": value(true), "1.0.1": null, "1.0.2": value(true), "2.0.0": value(false) });
  assert.match(tell(verdict).detail, / I left out 1 release whose tested neighbours gave the same result\. A range of at most 150 releases is run in full\.$/);
});

test("a release that did not run is named wherever the bug could hide in it", () => {
  const cases = [
    [{ "1.0.0": value(true), "2.0.0": value(false), "3.0.0": notLoaded() }, "2.0.0 broke it. That is the newest release that ran.", /3\.0\.0 came later and did not run\./],
    [{ "1.0.0": value(true), "2.0.0": notLoaded(), "3.0.0": missing("parse") }, "No release that ran fails this test.", /2\.0\.0 and 3\.0\.0 did not run, so it may also be there\./],
    [{ "1.0.0": missing("parse"), "2.0.0": value(false) }, "Every release that ran fails this test.", /1\.0\.0 did not run, so it may have worked there\./],
    [{ "1.0.0": value(false), "1.1.0": notLoaded(), "2.0.0": value(true) }, "2.0.0 fixed it.", /1\.1\.0 did not run, so the fix seen in 2\.0\.0 may have come there\./],
    [{ "1.0.0": value(true), "2.0.0": value(false), "3.0.0": value(true), "3.1.0": notLoaded(), "4.0.0": value(false) }, "It broke 2 times. It is still broken in 4.0.0.", /3\.1\.0 did not run, so the break seen in 4\.0\.0 may have come there\./],
    // Only a card can leave out a release between two that differ. A sweep never does.
    [{ "1.0.0": value(true), "2.0.0": null, "3.0.0": value(false) }, "3.0.0 broke it. That is the newest release that ran.", /2\.0\.0 did not run, so the break seen in 3\.0\.0 may have come there\.$/],
  ];
  for (const [releases, headline, detail] of cases) {
    const told = tell(sweep(releases));
    assert.equal(told.headline, headline);
    assert.match(told.detail, detail);
  }
});

test("says what every release came to, and names one when they differ", () => {
  const detail = (releases, expect) => tell(sweep(releases, expect)).detail.split(". ")[0];
  assert.equal(detail({ "1.0.0": value(1), "2.0.0": value(1) }, 2), "Each of them gave 1");
  assert.equal(detail({ "1.0.0": value(1), "2.0.0": value(3), "3.0.0": value(3) }, 2), "2.0.0, for one, gave 3");
  assert.equal(detail({ "1.0.0": threw("TypeError"), "2.0.0": threw("TypeError") }), "Each release that ran threw TypeError: it broke");
  assert.equal(detail({ "1.0.0": threw("TypeError"), "2.0.0": threw("RangeError") }), "1.0.0, for one, threw TypeError: it broke");
  assert.equal(detail({ "1.0.0": missing("nope"), "2.0.0": missing("nope") }), "None of these releases has an export called nope.");
  assert.equal(detail({ "1.0.0": missing("one"), "2.0.0": missing("other"), "3.0.0": missing("other") }), "2.0.0, for one, has no export called other.");
  const needs = (name) => ({ kind: "needs", name });
  assert.equal(detail({ "1.0.0": needs("document"), "2.0.0": needs("document") }), "Each of them needs document, which a browser worker does not have");
  assert.equal(detail({ "1.0.0": needs("window"), "2.0.0": needs("document"), "3.0.0": needs("document") }), "2.0.0, for one, needs document, which a browser worker does not have");
});

test("a very long answer is said in short, and kept in full", () => {
  const long = value("x".repeat(3900));
  const result = settle("1.0.0", [long, long], "y");
  assert.equal(result.says, `gave "${"x".repeat(294)}…`);
  assert.equal(result.outcome, long);
});

test("is right for every way in which six releases can come out", () => {
  const outcomes = { pass: value(true), fail: value(false), skip: notLoaded(), left: null };
  const ways = (length) => (length ? ways(length - 1).flatMap((way) => Object.keys(outcomes).map((state) => [...way, state])) : [[]]);
  for (const way of [1, 2, 3, 4, 5, 6].flatMap(ways)) {
    const verdict = sweep(Object.fromEntries(way.map((state, index) => [`${index}.0.0`, outcomes[state]])));
    const said = Object.values(tell(verdict)).join(" ");
    const story = `${way.join(", ")}: ${said}`;
    // The same question asked in another way: look only at the releases that passed or failed.
    const ran = way.flatMap((state, index) => (state === "pass" || state === "fail" ? [{ state, index }] : []));
    const turns = ran.slice(1).map((one, at) => [ran[at], one]).filter(([before, after]) => before.state !== after.state);
    const breaks = turns.filter(([before]) => before.state === "pass");
    const status = !ran.length ? "nothing-ran" : breaks.length ? "first-bad" : turns.length ? "only-fixed" : ran[0].state === "pass" ? "no-release" : "every-release";
    assert.equal(verdict.status, status, story);
    assert.deepEqual(verdict.breaks.map((one) => [one.lastGood, one.firstBad]), breaks.map((pair) => pair.map(({ index }) => `${index}.0.0`)), story);
    assert.equal(verdict.stillBad, ran.at(-1)?.state === "fail", story);
    for (const [, after] of turns) assert.ok(said.includes(`${after.index}.0.0`), story);
    if (!ran.length) continue;
    // A release that did not run is spoken of when the change may be in it. Without a change,
    // that is every one, unless its neighbours on both sides ran and came out the same.
    const ranOn = (side) => side.find((state) => state !== "left");
    const quiet = (state, index) => state === "left" && ranOn(way.slice(0, index).reverse()) && ranOn(way.slice(0, index).reverse()) === ranOn(way.slice(index + 1));
    const doubtful = turns.length
      ? ran.at(-1).index < way.length - 1 || turns.some(([before, after]) => after.index - before.index > 1)
      : way.some((state, index) => (state === "skip" || state === "left") && !quiet(state, index));
    assert.equal(said.includes("did not run"), doubtful, story);
  }
});
