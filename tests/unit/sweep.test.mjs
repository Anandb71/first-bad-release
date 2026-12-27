import assert from "node:assert/strict";
import { test } from "node:test";
import { ReproRunner } from "../../site/repro-card/runner.js";

/** A runner whose releases answer from a rule instead of from a browser. */
class PretendRunner extends ReproRunner {
  runs = [];

  constructor(answer, testError = "") {
    super({ sandbox: "none", lanes: 4 });
    this.answer = answer;
    this.testError = testError;
  }

  async compile() {
    return this.testError;
  }

  async run({ version }, { signal } = {}) {
    signal?.throwIfAborted();
    this.runs.push(version);
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 3));
    return this.answer(version, this.runs.filter((one) => one === version).length);
  }
}

const value = (data) => ({ kind: "value", value: data });
const patch = (version) => Number(version.split(".")[2]);
const versions = (count) => Array.from({ length: count }, (_, i) => `1.0.${i}`);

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

test("stops when it is told to", async () => {
  const stop = new AbortController();
  const runner = new PretendRunner(() => value(true));
  const sweep = runner.sweep({ package: "thing", versions: versions(50), test: "return 1;", expect: true }, { signal: stop.signal, onResult: () => stop.abort() });
  await assert.rejects(sweep, { name: "AbortError" });
  assert.ok(runner.runs.length < 20, `${runner.runs.length} runs`);
});
