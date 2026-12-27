// The code that runs next to a package, on made-up releases that live in memory. Node stands
// in for the browser's worker here. The browser tests run the same code in a real one.

import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import { harness } from "../../site/repro-card/harness.js";

const HOST = "https://cdn.jsdelivr.net/npm/";
/** Some of the globals sandbox.html finds in its window. */
const PAGE_NAMES = ["window", "document", "matchMedia", "customElements", "HTMLElement", "name", "status"];

const RELEASES = {
  // escape is only renamed in 3.0.0. As an ES module, and as the CommonJS build of one.
  "esm@2.0.0": "export const escape = (text) => { if (typeof text !== 'string') throw new TypeError('Expected a string'); return `<${text}>`; };",
  "esm@3.0.0": "export const escapeText = (text) => `<${text}>`;",
  "cjs@2.0.0": "export default { escape: (text) => `<${text}>` };",
  "cjs@3.0.0": "export default { escapeText: (text) => `<${text}>` };",
  // parse gives a wrong answer in 2.0.0.
  "parser@1.0.0": "export default (text) => ({ value: text });",
  "parser@2.0.0": "export default () => null;",
  "called@1.0.0": "export default (text) => text;",
  "called@2.0.0": "export const pad = (text) => text;",
  ...Object.fromEntries(Object.entries({
    bare: "matchMedia('print')", element: "text instanceof HTMLElement", registry: "customElements.get('x-y')", window: "window.matchMedia('print')",
    global: "globalThis.matchMedia('print')", undeclared: "status = 1", own: "undefinedVariable", range: "'x'.repeat(-1)",
  }).map(([name, code]) => [`uses-${name}@1.0.0`, `export default (text) => { ${code}; return text; };`])),
};

const pages = Object.fromEntries(Object.entries(RELEASES).map(([release, source]) => [`${HOST}${release}/+esm`, source]));
register(`data:text/javascript,${encodeURIComponent(`
  const pages = ${JSON.stringify(pages)};
  export const resolve = (specifier, context, next) => (specifier in pages ? { url: specifier, shortCircuit: true } : next(specifier, context));
  export const load = (url, context, next) => (url in pages ? { format: "module", source: pages[url], shortCircuit: true } : next(url, context));`)}`);

/** Run a test on one release the way sandbox.html has a worker do it. */
function run(release, code) {
  return new Promise((resolve) => {
    globalThis.addEventListener = (_, listener) => {
      const port = { postMessage: (message) => message.kind !== "loaded" && resolve(structuredClone(message)) };
      setTimeout(() => listener({ data: { type: "run", url: `${HOST}${release}/+esm`, test: code }, ports: [port], stopImmediatePropagation() {} }));
    };
    harness(PAGE_NAMES);
    delete globalThis.addEventListener;
  });
}

/** What came out, without the parts that differ from run to run. */
async function outcomeOf(release, code) {
  const { kind, value, name, names, message } = await run(release, code);
  return kind === "value" ? value : kind === "missing" ? `missing ${names.join(" and ")}` : kind === "needs" ? `needs ${name}` : message;
}

test("a renamed export is missing, however the test asks for it", async () => {
  for (const code of [
    "return pkg.escape('a');",
    "const { escape } = pkg; return escape('a');",
    "const { escape, escapeText } = pkg; return escape('a');",
    "try { pkg.escape('a'); return 'no error'; } catch (error) { return error.name; }",
    "try { return pkg.escape('a'); } catch (error) { return error.message; }",
    "try { return pkg.escape('a'); } catch (error) { return { failed: String(error) }; }",
  ]) assert.equal(await outcomeOf("esm@3.0.0", code), "missing escape", code);
  for (const code of [
    "return pkg.default.escape('a');",
    "const { escape } = pkg.default; return escape('a');",
    "const { escape: quote } = pkg.default; return quote('a');",
    "try { pkg.default.escape('a'); return 'no error'; } catch (error) { return error.name; }",
  ]) assert.equal(await outcomeOf("cjs@3.0.0", code), "missing default.escape", code);
  assert.equal(await outcomeOf("cjs@3.0.0", "return pkg.escape('a');"), "missing escape");
  assert.equal(await outcomeOf("called@2.0.0", "return pkg('a');"), "missing default");
});

test("the same tests get an answer from a release that has the export", async () => {
  assert.equal(await outcomeOf("esm@2.0.0", "return pkg.escape('a');"), "<a>");
  assert.equal(await outcomeOf("cjs@2.0.0", "return pkg.escape('a') + pkg.default.escape('b');"), "<a><b>");
  assert.equal(await outcomeOf("esm@2.0.0", "try { pkg.escape(5); return 'no error'; } catch (error) { return error.name; }"), "TypeError");
  assert.equal(await outcomeOf("called@1.0.0", "return pkg('a');"), "a");
});

test("a test that falls back on another export gets that one's answer, right or wrong", async () => {
  const code = "const parse = pkg.parse ?? pkg.default; return parse('x').value;";
  assert.equal(await outcomeOf("parser@1.0.0", code), "x");
  assert.match(await outcomeOf("parser@2.0.0", code), /^TypeError: Cannot read properties of null/);
  assert.equal(await outcomeOf("esm@3.0.0", "return (pkg.escape ?? pkg.escapeText)('a');"), "<a>");
});

test("a test may ask whether an export is there", async () => {
  assert.equal(await outcomeOf("esm@3.0.0", "return typeof pkg.escape;"), "undefined");
  assert.equal(await outcomeOf("esm@3.0.0", "return 'escape' in pkg;"), false);
  assert.deepEqual(await outcomeOf("esm@3.0.0", "return Object.keys(pkg);"), ["escapeText"]);
});

test("a package that wants a page is told apart from one with a bug", async () => {
  const code = "return pkg.default('a');";
  assert.equal(await outcomeOf("uses-bare@1.0.0", code), "needs matchMedia");
  assert.equal(await outcomeOf("uses-element@1.0.0", code), "needs HTMLElement");
  assert.equal(await outcomeOf("uses-registry@1.0.0", code), "needs customElements");
  assert.equal(await outcomeOf("uses-window@1.0.0", code), "needs window");
  assert.equal(await outcomeOf("uses-global@1.0.0", code), "needs matchMedia");
  assert.equal(await outcomeOf("uses-undeclared@1.0.0", code), "ReferenceError: status is not defined");
  assert.equal(await outcomeOf("uses-own@1.0.0", code), "ReferenceError: undefinedVariable is not defined");
  assert.equal(await outcomeOf("uses-range@1.0.0", code), "RangeError: Invalid count value: -1");
  // The same words out of the test itself are the test's own mistake.
  assert.equal(await outcomeOf("called@1.0.0", "return document.title;"), "ReferenceError: document is not defined");
});
