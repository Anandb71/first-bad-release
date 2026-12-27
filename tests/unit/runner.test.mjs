// The runner's side of the sandbox: what it makes of each answer, and when it asks again.
// The frame here is a stand-in that answers from a rule.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ReproRunner } from "../../site/repro-card/runner.js";
import { pretendWeb, value } from "./support.mjs";

afterEach(() => { delete globalThis.document; });

/** A runner whose sandbox answers each job with answer(job), or not at all when that is null. */
function runnerWith(answer, options = {}) {
  const jobs = [];
  const ports = [];
  const frame = {
    setAttribute(name, content) { this[name] = content; },
    addEventListener(_, listener) { this.loaded = listener; },
    remove() {},
    contentWindow: {
      postMessage(message, target, [port]) {
        ports.push(port);
        port.onmessage = ({ data: { id, job, stop } }) => {
          jobs.push(stop ? "stop" : job);
          const result = stop ? null : answer(job);
          if (!stop && job.type === "run") port.postMessage({ id, loaded: true });
          if (result) port.postMessage({ id, result });
        };
        port.postMessage({ ready: true });
      },
    },
  };
  globalThis.document = { createElement: () => frame, body: { append: () => queueMicrotask(() => frame.loaded()) } };
  const runner = new ReproRunner({ sandbox: "sandbox.html", ...options });
  return { runner, jobs, frame, close: () => ports.forEach((port) => port.close()) };
}

/** Run a test once in such a sandbox and give what the runner says came out. */
async function outcomeOf(answer) {
  const { runner, jobs, close } = runnerWith(answer);
  try {
    return { outcome: await runner.run({ package: "thing", version: "1.0.0", test: "return 1;" }), jobs };
  } finally {
    close();
  }
}

const NOT_FETCHED = { kind: "not-loaded", message: "TypeError: Failed to fetch dynamically imported module: https://x" };

test("package code gets a frame with nothing but scripts allowed", async () => {
  const { runner, frame, close } = runnerWith(() => value(1));
  await runner.run({ package: "thing", version: "1.0.0", test: "return 1;" });
  assert.equal(frame.sandbox, "allow-scripts");
  close();
});

test("a package that mentions window gets one that is only a name, and then its answer counts", async () => {
  const threw = (name, message) => ({ kind: "threw", name, message: `${name}: ${message}` });
  const second = async (answer) => (await outcomeOf((job) => (job.asPage ? answer : { kind: "needs", name: "window" }))).outcome;
  for (const answer of [value(1), threw("RangeError", "Invalid array length"), threw("TypeError", "Expected a string, got undefined"), { kind: "needs", name: "document" }]) {
    assert.deepEqual(await second(answer), answer);
  }
  for (const answer of [threw("TypeError", "Cannot read properties of undefined (reading 'body')"), threw("TypeError", "window.draw is not a function"),
    threw("TypeError", "undefined is not an object (evaluating 'window.document.body')"), { kind: "not-loaded", message: "TypeError: window.document is undefined" }, { kind: "timeout", ms: 2000 }]) {
    assert.deepEqual(await second(answer), { kind: "needs", name: "window" });
  }
});

test("a file that did not come is asked for twice, and then looked into", async () => {
  let tries = 0;
  const lucky = await outcomeOf(() => ((tries += 1) === 1 ? NOT_FETCHED : value(1)));
  assert.deepEqual(lucky.outcome, value(1));

  const url = "https://cdn.jsdelivr.net/npm/thing@1.0.0/+esm";
  const reasons = [["Couldn't find the requested release version 1.0.0.", 404, "jsDelivr has no such release."], ["Couldn't find the requested file.", 404, "It names no file that a browser could load. Packages with only types or data are like that."],
    ["", 500, "jsDelivr could not make a browser build of this release (500)."], ["export {}", 200, "Part of this release could not be downloaded, often because it needs another package that has no browser build."]];
  for (const [text, status, message] of reasons) {
    globalThis.fetch = async (asked) => {
      assert.equal(asked, url);
      return { ok: status === 200, status, text: async () => text };
    };
    const { outcome, jobs } = await outcomeOf(() => NOT_FETCHED);
    assert.deepEqual([outcome, jobs.length], [{ kind: "not-loaded", message }, 2]);
  }
  pretendWeb({});
});

test("a build that says it uses a part of Node is not a package that is broken", async () => {
  const { outcome } = await outcomeOf(() => ({ kind: "not-loaded", message: 'Error: /npm/thing@1.0.0/+esm - unsupported Node.js built-in module "node:fs"' }));
  assert.deepEqual(outcome, { kind: "needs", name: "Node's fs module" });
});

test("a test that never ends is stopped, and so is a release that never arrives", async () => {
  const { runner, jobs, close } = runnerWith(() => null, { runLimit: 20, loadLimit: 20 });
  const outcome = await runner.run({ package: "thing", version: "1.0.0", test: "return 1;" });
  assert.deepEqual(outcome, { kind: "timeout", ms: 20 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(jobs.at(-1), "stop", "the worker is told to end");
  await assert.rejects(runner.exports("thing", "1.0.0"), /It did not load within 0\.02 seconds\./);
  close();
});
