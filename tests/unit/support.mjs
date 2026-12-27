// Stand-ins for the browser and the web, so the unit tests need neither.

import { afterEach } from "node:test";
import { ReproRunner } from "../../site/repro-card/runner.js";

/** A runner whose releases answer from a rule instead of from a browser. */
export class PretendRunner extends ReproRunner {
  runs = [];

  /** answer(version, run) gives an outcome. testError is what compiling any test gives. */
  constructor(answer, testError = "") {
    super({ sandbox: "none", lanes: 4 });
    this.answer = answer;
    this.testError = testError;
  }

  async compile() {
    return this.testError;
  }

  async exports() {
    return [{ name: "default", type: "function", parameters: 1 }];
  }

  async run({ version, limitMs }, { signal } = {}) {
    signal?.throwIfAborted();
    this.runs.push(version);
    this.limitMs = limitMs;
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 3));
    signal?.throwIfAborted();
    return this.answer(version, this.runs.filter((one) => one === version).length);
  }
}

export const value = (data) => ({ kind: "value", value: data });
export const patch = (version) => Number(version.split(".")[2]);
export const versions = (count) => Array.from({ length: count }, (_, i) => `1.0.${i}`);

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/**
 * Answer every request of a test from a list of pages: address to text, data or a status.
 * Anything else is a 404, so no test ever reaches the real web. Gives the addresses asked.
 */
export function pretendWeb(pages) {
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const page = pages[url] ?? 404;
    const status = typeof page === "number" ? page : 200;
    const text = typeof page === "string" ? page : JSON.stringify(page);
    return { ok: status === 200, status, text: async () => text, json: async () => JSON.parse(text) };
  };
  return asked;
}

/** A small npm with one package, thing, whose repository is maker/thing. */
export function pretendNpm(names = versions(10), more = {}) {
  const latest = names.at(-1);
  return pretendWeb({
    "https://data.jsdelivr.com/v1/packages/npm/thing": { versions: names.map((version) => ({ version })).reverse() },
    [`https://data.jsdelivr.com/v1/packages/npm/thing@${latest}?structure=flat`]: { files: [{ name: "/readme.md" }, { name: "/index.js" }] },
    [`https://cdn.jsdelivr.net/npm/thing@${latest}/readme.md`]: "# thing\n\n```js\nthing('a');\n```\n",
    ...Object.fromEntries(names.map((version) => [`https://cdn.jsdelivr.net/npm/thing@${version}/package.json`, { repository: { url: "git+https://github.com/maker/thing.git" } }])),
    ...more,
  });
}
