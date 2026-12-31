// Runs one test against many releases of a package, in the visitor's own browser.
//
// Every run gets a fresh worker inside a sandboxed frame (see sandbox.html), and every
// release runs twice, because an answer that does not repeat proves nothing.

import { harness } from "./harness.js";
import { nextToRun } from "./plan.js";
import { moduleUrl } from "./releases.js";
import { judge, notRun, sayOutcome, settle } from "./verdict.js";

const START_LIMIT = 10000;
export const LONGEST_TEST = 8000;

/** Messages that mean the browser never got the file, as opposed to a package that failed while loading. */
const NOT_FETCHED = /dynamically imported module|importing a module script failed/i;
/** What jsDelivr's build of a package throws when the package uses a part of Node that no browser has. */
const NODE_PART = /unsupported Node\.js built-in module "(?:node:)?([^"]+)"/;
/** What code throws when it reaches for something that is not there. */
const NOT_THERE = /\b(?:of|is) undefined\b|\bundefined (?:is|has)\b|is not a (?:function|constructor)/;

export class ReproRunner {
  #sandbox;
  #loadLimit;
  #runLimit;
  #lanes;
  #frame = null;
  #connection = null;
  #waiting = new Map();
  #lastId = 0;

  /**
   * sandbox: where sandbox.html is served from.
   * lanes: how many releases run side by side.
   * loadLimit: how long a release may take to download, in milliseconds.
   * runLimit: how long the test may take after that.
   */
  constructor({
    sandbox = new URL("./sandbox.html", import.meta.url).href,
    lanes = Math.min(8, Math.max(2, globalThis.navigator?.hardwareConcurrency || 4)),
    loadLimit = 15000,
    runLimit = 2000,
  } = {}) {
    this.#sandbox = sandbox;
    this.#lanes = lanes;
    this.#loadLimit = loadLimit;
    this.#runLimit = runLimit;
  }

  get runLimit() {
    return this.#runLimit;
  }

  /** Check that a test can be read as code. Gives "" or the reason it cannot. */
  async compile(test, { signal } = {}) {
    checkTest(test);
    const outcome = await this.#job({ type: "compile", test }, signal);
    return outcome.kind === "bad-test" ? outcome.message : "";
  }

  /** What one release exports: [{name, type, parameters}]. */
  async exports(packageName, version, { signal } = {}) {
    const outcome = await this.#load({ type: "exports", url: moduleUrl(packageName, version) }, signal);
    if (outcome.kind !== "exports") throw new Error(sayOutcome(outcome));
    return outcome.exports;
  }

  /** Run the test once against one release and give the raw outcome. */
  async run({ package: packageName, version, test, limitMs = this.#runLimit }, { signal } = {}) {
    checkTest(test);
    return this.#load({ type: "run", url: moduleUrl(packageName, version), test }, signal, limitMs);
  }

  /** Run the test against one release until its answer has had the chance to repeat. */
  async check({ package: packageName, version, test, expect, runs = 2, limitMs }, { signal } = {}) {
    const outcomes = [];
    while (outcomes.length < runs) {
      const outcome = await this.run({ package: packageName, version, test, limitMs }, { signal });
      outcomes.push(outcome);
      // A release that cannot run once will not run the second time either.
      if (!["value", "threw", "timeout"].includes(outcome.kind)) break;
    }
    return settle(version, outcomes, expect);
  }

  /**
   * Run the test across the releases and judge the results.
   *
   * versions: oldest first. A package with very many releases is bisected, and the ones that
   * were not needed are marked not-run. first names releases to run before any other.
   *
   * onStart() is called when the test turned out to be readable and the first release is
   * about to run, onResult(result, results) as each release finishes. Gives {results, verdict}.
   */
  async sweep({ package: packageName, versions, first = [], test, expect, runs = 2, limitMs }, { signal, onStart, onResult } = {}) {
    const testError = await this.compile(test, { signal });
    if (testError) return { results: [], verdict: judge([], { testError }) };
    onStart?.();
    const found = new Map();
    for (let batch = first.length ? first : nextToRun(versions, found); batch.length; batch = nextToRun(versions, found)) {
      const queue = [...batch];
      const lane = async () => {
        while (queue.length) {
          const version = queue.shift();
          const result = await this.check({ package: packageName, version, test, expect, runs, limitMs }, { signal });
          found.set(version, result);
          onResult?.(result, found);
        }
      };
      try {
        await Promise.all(Array.from({ length: Math.min(this.#lanes, batch.length) }, lane));
      } finally {
        // When one lane fails, the sweep is over. The others must not go on by themselves.
        queue.length = 0;
      }
    }
    const results = versions.map((version) => found.get(version) ?? notRun(version));
    return { results, verdict: judge(results) };
  }

  /** Remove the frame and every worker in it. The next run starts a new one. */
  close() {
    this.#frame?.remove();
    this.#frame = null;
    this.#connection = null;
    for (const job of [...this.#waiting.values()]) job.finish({ kind: "not-loaded", message: "The sandbox was closed." });
  }

  /** Run a job that downloads a release, and say why in plain words when it cannot. */
  async #load(job, signal, limitMs) {
    let outcome = await this.#job(job, signal, limitMs);
    if (outcome.kind === "not-loaded" && NOT_FETCHED.test(outcome.message)) {
      outcome = await this.#job(job, signal, limitMs);
      if (outcome.kind === "not-loaded" && NOT_FETCHED.test(outcome.message)) return { kind: "not-loaded", ...await whyNotLoaded(job.url, signal) };
    }
    const nodePart = outcome.kind === "not-loaded" && NODE_PART.exec(outcome.message)?.[1];
    if (nodePart) return { kind: "needs", name: `Node's ${nodePart} module` };
    if (outcome.kind === "needs" && ["window", "global"].includes(outcome.name)) {
      const again = await this.#job({ ...job, asPage: true }, signal, limitMs);
      // When it now misses something else, or waits for it, it wants more of a page than the name.
      const wantsMore = again.kind === "timeout" || (["threw", "not-loaded"].includes(again.kind) && again.message.startsWith("TypeError") && NOT_THERE.test(again.message));
      if (!wantsMore) return again;
    }
    return outcome;
  }

  async #job(job, signal, limitMs = this.#runLimit) {
    signal?.throwIfAborted();
    const port = await (this.#connection ??= this.#connect());
    signal?.throwIfAborted();
    const id = ++this.#lastId;
    const outcome = await new Promise((resolve, reject) => {
      let timer = 0;
      const leave = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
        this.#waiting.delete(id);
      };
      const finish = (result) => {
        leave();
        resolve(result);
      };
      const stop = () => {
        leave();
        port.postMessage({ stop: id });
        reject(signal.reason);
      };
      const limit = (ms, result) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          port.postMessage({ stop: id });
          finish(result);
        }, ms);
      };
      signal?.addEventListener("abort", stop, { once: true });
      this.#waiting.set(id, { finish, loaded: () => limit(limitMs, { kind: "timeout", ms: limitMs }) });
      limit(this.#loadLimit, { kind: "not-loaded", message: `It did not load within ${this.#loadLimit / 1000} seconds.` });
      port.postMessage({ id, job });
    });
    if (outcome.kind === "no-worker") throw new Error(`This browser could not start the sandbox: ${outcome.message}`);
    return outcome;
  }

  /** Load the sandbox and hand it a private port, so nothing else on the page can use it. */
  #connect() {
    const frame = document.createElement("iframe");
    // allow-scripts alone gives the frame an origin of its own, with no storage and no way
    // to reach this page. Never add allow-same-origin here.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.hidden = true;
    frame.title = "Sandbox for package code";
    this.#frame = frame;
    const connection = new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      const timer = setTimeout(() => reject(new Error("The sandbox did not start. Reload the page and try again.")), START_LIMIT);
      port1.onmessage = ({ data }) => {
        if (data.ready) {
          clearTimeout(timer);
          resolve(port1);
          return;
        }
        const job = this.#waiting.get(data.id);
        if (data.loaded) job?.loaded();
        else job?.finish(data.result);
      };
      frame.addEventListener("load", () => {
        frame.contentWindow.postMessage({ type: "repro-card", harness: String(harness) }, "*", [port2]);
      }, { once: true });
      frame.src = this.#sandbox;
      document.body.append(frame);
    });
    connection.catch(() => this.close());
    return connection;
  }
}

function checkTest(test) {
  if (typeof test !== "string" || !test.trim()) throw new Error("Write a test first.");
  if (test.length > LONGEST_TEST) throw new Error(`The test is ${test.length} characters long. The limit is ${LONGEST_TEST}.`);
}

/**
 * The browser only says that an import failed. Ask for the same file to learn why.
 *
 * offline marks the one reason that lies in the connection and not in the release.
 */
async function whyNotLoaded(url, signal) {
  try {
    const response = await fetch(url, { signal, credentials: "omit" });
    if (response.ok) return { message: "Part of this release could not be downloaded, often because it needs another package that has no browser build." };
    if (response.status === 404) {
      return { message: /version/.test(await response.text()) ? "jsDelivr has no such release." : "It names no file that a browser could load. Packages with only types or data are like that." };
    }
    return { message: `jsDelivr could not make a browser build of this release (${response.status}).` };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { message: "jsDelivr could not be reached. Check your connection.", offline: true };
  }
}
