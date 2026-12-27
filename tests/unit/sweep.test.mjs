import assert from "node:assert/strict";
import { test } from "node:test";
import { patch, PretendRunner, value, versions } from "./support.mjs";

test("runs every release twice and keeps them in order", async () => {
  const runner = new PretendRunner((version) => value(patch(version) < 7));
  const seen = [];
  const { results, verdict } = await runner.sweep({ package: "thing", versions: versions(10), test: "return 1;", expect: true }, { onResult: (result) => seen.push(result.version) });
  assert.equal(runner.runs.length, 20);
  assert.deepEqual(results.map((result) => result.version), versions(10));
  assert.equal(seen.length, 10);
  assert.equal(verdict.firstBad, "1.0.7");
});

test("does not run anything when the test cannot be read", async () => {
  const runner = new PretendRunner(() => value(true), "SyntaxError: nope");
  const { results, verdict } = await runner.sweep({ package: "thing", versions: versions(10), test: "(", expect: true });
  assert.deepEqual([runner.runs.length, results.length, verdict.status], [0, 0, "broken-test"]);
});

test("runs a release that cannot load only once", async () => {
  const runner = new PretendRunner((version) => (patch(version) === 1 ? { kind: "not-loaded", message: "gone" } : value(true)));
  await runner.sweep({ package: "thing", versions: versions(3), test: "return 1;", expect: true });
  assert.equal(runner.runs.length, 5);
});

test("catches an answer that changes on the second run", async () => {
  const runner = new PretendRunner((version, run) => value(patch(version) === 2 ? run === 1 : true));
  const { verdict } = await runner.sweep({ package: "thing", versions: versions(5), test: "return 1;", expect: true });
  assert.equal(verdict.status, "flaky");
});

test("bisects a package with very many releases and marks the rest", async () => {
  const runner = new PretendRunner((version) => value(patch(version) < 611));
  const { results, verdict } = await runner.sweep({ package: "thing", versions: versions(900), test: "return 1;", expect: true });
  assert.deepEqual([verdict.lastGood, verdict.firstBad], ["1.0.610", "1.0.611"]);
  assert.equal(results.length, 900);
  assert.ok(runner.runs.length < 200, `${runner.runs.length} runs`);
  assert.equal(verdict.counts.notRun, 900 - runner.runs.length / 2);
});

test("runs the releases it is told to run first, and then closes in on what they show", async () => {
  const runner = new PretendRunner((version) => value(patch(version) < 611));
  const first = ["1.0.0", "1.0.600", "1.0.620", "1.0.899"];
  const { verdict } = await runner.sweep({ package: "thing", versions: versions(900), first, test: "return 1;", expect: true });
  assert.deepEqual([...new Set(runner.runs)].slice(0, 4).sort(), first);
  assert.deepEqual([verdict.lastGood, verdict.firstBad], ["1.0.610", "1.0.611"]);
  assert.ok(runner.runs.length < 20, `${runner.runs.length} runs`);
});

test("says when it starts, and not for a test that cannot be read", async () => {
  for (const [testError, starts] of [["", 1], ["SyntaxError: nope", 0]]) {
    let started = 0;
    await new PretendRunner(() => value(true), testError).sweep({ package: "thing", versions: versions(3), test: "return 1;", expect: true }, { onStart: () => { started += 1; } });
    assert.equal(started, starts);
  }
});

test("a sweep that fails halfway leaves nothing running", async () => {
  const runner = new PretendRunner((version) => {
    if (patch(version) === 1) throw new Error("This browser could not start the sandbox.");
    return value(true);
  });
  await assert.rejects(runner.sweep({ package: "thing", versions: versions(100), test: "return 1;", expect: true }), /could not start the sandbox/);
  const { length } = runner.runs;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(runner.runs.length <= length + 8, `${runner.runs.length - length} runs after the end`);
});

test("stops when it is told to", async () => {
  const stop = new AbortController();
  const runner = new PretendRunner(() => value(true));
  const sweep = runner.sweep({ package: "thing", versions: versions(50), test: "return 1;", expect: true }, { signal: stop.signal, onResult: () => stop.abort() });
  await assert.rejects(sweep, { name: "AbortError" });
  assert.ok(runner.runs.length < 20, `${runner.runs.length} runs`);
});
