import assert from "node:assert/strict";
import { test } from "node:test";
import { nextToRun } from "../../site/repro-card/plan.js";

const releases = (count) => Array.from({ length: count }, (_, i) => `1.${i}.0`);

/** Run the plan to its end against a rule that says what each release does. */
function follow(versions, stateOf, cap) {
  const results = new Map();
  for (let rounds = 0; rounds < 50; rounds += 1) {
    const batch = nextToRun(versions, results, cap);
    if (!batch.length) return results;
    for (const version of batch) {
      assert.ok(!results.has(version), `${version} ran twice`);
      results.set(version, { state: stateOf(versions.indexOf(version)) });
    }
  }
  throw new Error("The plan never ends.");
}

test("runs every release of a normal package", () => {
  const versions = releases(33);
  assert.deepEqual([...follow(versions, () => "pass").keys()], versions);
});

test("finds the exact break among a thousand releases with a tenth of the runs", () => {
  const versions = releases(1000);
  for (const bad of [1, 2, 437, 998, 999]) {
    const results = follow(versions, (index) => (index < bad ? "pass" : "fail"));
    assert.equal(results.get(versions[bad - 1])?.state, "pass", `release before ${bad}`);
    assert.equal(results.get(versions[bad])?.state, "fail", `release ${bad}`);
    assert.ok(results.size <= 100, `${results.size} runs`);
  }
});

test("pins down a break and its fix", () => {
  const versions = releases(600);
  const results = follow(versions, (index) => (index >= 200 && index < 340 ? "fail" : "pass"));
  for (const index of [199, 200, 339, 340]) assert.ok(results.has(versions[index]), `release ${index}`);
});

test("goes on past releases that cannot run, and stops", () => {
  const versions = releases(400);
  const results = follow(versions, (index) => (index % 3 === 0 ? "skip" : index < 211 ? "pass" : "fail"));
  // 210 cannot run, so the closest pair that ran is 209 and 211.
  assert.equal(results.get(versions[209])?.state, "pass");
  assert.equal(results.get(versions[210])?.state, "skip");
  assert.equal(results.get(versions[211])?.state, "fail");
});
