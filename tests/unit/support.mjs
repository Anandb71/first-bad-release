// Stand-ins for the browser and the web, so the unit tests need neither.

import { afterEach } from "node:test";
import { ReproRunner } from "../../site/repro-card/runner.js";
import { ActionRegistry } from "../../site/runtime/actions.js";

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

/**
 * Register one side's actions the way the runtime does.
 *
 * Gives them by name, and two ways to run one: run() gives its result, and receipt() what the
 * runtime keeps of it, which is {result, slyData}. Both give null after a no.
 */
export function registered(register, network) {
  const registry = new ActionRegistry();
  register({ register: (definition) => registry.register({ base: "http://127.0.0.1", network }, definition) });
  const receipt = async (name, args = {}, { slyData, confirm = async () => true } = {}) => {
    const plan = registry.prepare({ kind: "action", action: `http://127.0.0.1/${network}#${name}`, arguments: args });
    Object.assign(plan[0], { slyData });
    return (await registry.execute(plan, confirm, "test"))?.[0] ?? null;
  };
  const run = async (name, args, confirm) => (await receipt(name, args, { confirm }))?.result ?? null;
  return { actions: Object.fromEntries([...registry.entries.values()].map((entry) => [entry.name, entry])), run, receipt };
}

/** Let the pages' own runners find that thing broke in 1.0.4, without a browser. Gives an undo. */
export function pretendSweep(answer = (version) => value(patch(version) < 4)) {
  pretendNpm();
  const { compile, run } = ReproRunner.prototype;
  Object.assign(ReproRunner.prototype, { compile: async () => "", run: async ({ version }) => answer(version) });
  return () => Object.assign(ReproRunner.prototype, { compile, run });
}

/** An agent's instructions as the model gets them, with the shared texts filled in. */
export const instructionsOf = (network, agent) => agent.instructions.replace(/\{(\w+)\}/g, (_, name) => network.commondefs.replacement_strings[name]);

/**
 * Let the scripted model work on one message. results holds what each tool gives, and is also
 * the list of tools the agent has. Gives its steps and its answer.
 */
export function follow(nextStep, message, results) {
  const tools = Object.keys(results).map((name) => ({ function: { name } }));
  const messages = [{ role: "user", content: message }];
  const steps = [];
  for (;;) {
    const { text, calls: [next] } = nextStep({ messages, tools });
    if (!next) return { steps, text };
    steps.push(Object.keys(next.args).length ? [next.name, next.args] : next.name);
    const result = results[next.name];
    messages.push({ role: "tool", name: next.name, content: typeof result === "string" ? result : JSON.stringify({ status: "succeeded", result: { ok: true, ...result } }) });
  }
}
