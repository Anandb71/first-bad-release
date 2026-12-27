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

test("finds a short good or bad stretch next to releases that cannot run", () => {
  const versions = releases(300);
  const edges = (stateOf) => {
    const results = follow(versions, stateOf);
    assert.ok(results.size < 110, `${results.size} runs`);
    return versions.flatMap((version, index) => (results.has(version) && index && stateOf(index) !== stateOf(index - 1) ? [index] : []));
  };
  for (let start = 1; start < 297; start += 7) {
    assert.deepEqual(edges((index) => (index < start ? "skip" : index < start + 2 ? "pass" : "fail")), [start, start + 2], "good for two releases, then broken");
    assert.deepEqual(edges((index) => (index < start ? "pass" : index < start + 2 ? "fail" : "skip")), [start, start + 2], "broken for two releases, then it needs Node");
  }
});

test("leaves out a release only when its tested neighbours came out the same", () => {
  const versions = releases(400);
  // A repeatable jumble: long stretches, short ones and releases that cannot run.
  const stateOf = (index) => ["pass", "pass", "fail", "skip", "pass"][Math.floor(Math.abs(Math.sin(Math.floor(index / 9))) * 5)];
  const results = follow(versions, stateOf);
  assert.ok(results.size < versions.length);
  let last = null;
  for (const [index, version] of versions.entries()) {
    if (!results.has(version)) continue;
    if (last !== null && index - last > 1) assert.equal(stateOf(last), stateOf(index), `${versions[last]} and ${version}`);
    last = index;
  }
  assert.ok(results.has(versions[0]) && results.has(versions.at(-1)));
});
