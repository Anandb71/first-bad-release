// The code that runs inside the sandbox's worker, next to the package and the test.
//
// runner.js turns this function into text and hands it to sandbox.html, which starts a
// fresh worker from it for every single run. So it has to stand on its own: nothing from
// outside the function exists in there.

export function harness() {
  "use strict";

  // The package and the test share this worker and may replace globals. Keep the originals
  // before either of them loads.
  const { stringify } = JSON;
  const { now } = performance;
  const time = now.bind(performance);
  const later = setTimeout;
  const AsyncFunction = (async () => {}).constructor;
  const LONGEST_ANSWER = 4000;
  // What a page or Node has and this worker does not. A package that asks for one of these
  // cannot run here, which says nothing about the bug.
  const ELSEWHERE = /^(?:window|document|localStorage|sessionStorage|Element|HTML\w*Element|Node|DOMParser|XMLSerializer|MutationObserver|Image|process|global|Buffer|require|module|exports|__dirname|__filename|setImmediate|SharedArrayBuffer)$/;

  /** Turn any value into plain data. What JSON cannot hold becomes {"$kind": text}. */
  const toData = (value, parents = []) => {
    if (value === null || typeof value === "string" || typeof value === "boolean") return value;
    // Adding 0 turns -0 into 0, which is what almost everyone means.
    if (typeof value === "number") return Number.isFinite(value) ? value + 0 : { $number: String(value) };
    if (value === undefined) return { $undefined: true };
    if (typeof value === "bigint") return { $bigint: String(value) };
    if (typeof value === "symbol") return { $symbol: String(value) };
    if (typeof value === "function") return { $function: value.name || "anonymous" };
    if (parents.includes(value)) return { $circular: true };
    const inside = [...parents, value];
    if (Array.isArray(value)) return Array.from(value, (item) => toData(item, inside));
    const kind = Object.prototype.toString.call(value).slice(8, -1);
    if (kind === "Date") return { $date: Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString() };
    if (kind === "RegExp") return { $regexp: String(value) };
    if (kind === "Error" || value instanceof Error) return { $error: describe(value) };
    if (kind === "Map") return { $map: Array.from(value, ([key, item]) => [toData(key, inside), toData(item, inside)]) };
    if (kind === "Set") return { $set: Array.from(value, (item) => toData(item, inside)) };
    if (ArrayBuffer.isView(value) && kind !== "DataView") return Array.from(value, (item) => toData(item, inside));
    if (typeof value.toJSON === "function") return toData(value.toJSON(), inside);
    // No prototype, so a key called __proto__ is only a key.
    const data = Object.create(null);
    for (const key of Object.keys(value)) data[key] = toData(value[key], inside);
    return data;
  };

  /** An error as "Name: message", even when package code threw something odd. */
  function describe(error) {
    try {
      const text = error instanceof Error ? `${error.name}: ${error.message}` : `a value that is not an error, ${String(error)}`;
      return text.length > 300 ? `${text.slice(0, 300)}…` : text;
    } catch {
      return "something that cannot be printed";
    }
  }

  /** What `import x from "package"` gives, also for CommonJS builds made by a compiler. */
  const mainOf = (namespace) => {
    const main = namespace.default;
    return main && typeof main === "object" && main.__esModule && "default" in main ? main.default : main;
  };

  const canHoldNames = (value) => value !== null && (typeof value === "object" || typeof value === "function");

  /**
   * The `pkg` a test sees. pkg.default and pkg.anyName work the same for ES modules and
   * for CommonJS, where every name sits on the default export. Names the release does not
   * have are written down, so a renamed export is not mistaken for a bug.
   */
  const asPackage = (namespace, missing) => {
    const main = mainOf(namespace);
    const places = [namespace, namespace.default, main].filter(canHoldNames);
    const holderOf = (name) => places.find((place) => name in place);
    const read = (name) => {
      if (name === "default" && main !== undefined) return main;
      const holder = holderOf(name);
      if (holder) return holder[name];
      // "then" is what await looks for, not the test.
      if (typeof name === "string" && name !== "then" && name !== "toJSON") missing.add(name);
      return undefined;
    };
    const needsMain = () => {
      if (typeof main !== "function") throw new TypeError("pkg is not a function here. Call one of its exports, such as pkg.default(...) or pkg.name(...).");
      return main;
    };
    // A bound function can be called and constructed, and has no fixed properties of its own.
    const target = function () {}.bind();
    delete target.name;
    delete target.length;
    return new Proxy(target, {
      get: (_, name) => read(name),
      has: (_, name) => (name === "default" ? main !== undefined : Boolean(holderOf(name))),
      ownKeys: () => [...new Set(places.flatMap((place) => Object.keys(place)))],
      getOwnPropertyDescriptor: (_, name) => (name === "default" || holderOf(name)
        ? { value: read(name), enumerable: true, configurable: true, writable: true } : undefined),
      apply: (_, self, args) => Reflect.apply(needsMain(), self, args),
      construct: (_, args) => Reflect.construct(needsMain(), args),
    });
  };

  /** Whether an error came out of the package's own code, by the first line of its stack. */
  const thrownByPackage = (error, host) => {
    const stack = String((error && error.stack) || "");
    const header = `${error && error.name}: ${error && error.message}`;
    const lines = (stack.startsWith(header) ? stack.slice(header.length) : stack).split("\n");
    return (lines.find((line) => /^\s+at\s|@/.test(line)) || "").includes(host);
  };

  /** The page or Node global that a ReferenceError says is missing here, or "". */
  const neededElsewhere = (error) => {
    if (!(error instanceof ReferenceError)) return "";
    const [, name] = /^(?:Can't find variable: )?([\w$]+)(?: is not defined)?$/.exec(error.message) || [];
    return name && ELSEWHERE.test(name) ? name : "";
  };

  /** The names a release exports, so a test can be written against what is really there. */
  const listExports = (namespace) => {
    const found = new Map();
    const add = (name, value) => {
      if (found.size >= 60 || found.has(name)) return;
      const type = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
      found.set(name, type === "function" ? { name, type, parameters: value.length } : { name, type });
    };
    const main = mainOf(namespace);
    if (main !== undefined) add("default", main);
    for (const place of [namespace, namespace.default, main].filter(canHoldNames)) {
      for (const name of Object.keys(place)) {
        if (name === "default" || name === "__esModule") continue;
        try { add(name, place[name]); } catch { /* a getter that throws is not worth listing */ }
      }
    }
    return [...found.values()];
  };

  const compile = (test) => new AsyncFunction("pkg", `"use strict";\n${test}\n`);

  const work = async ({ type, url, test, asPage }, send) => {
    // Older packages often say window or global where they only mean the global object.
    if (asPage) globalThis.window = globalThis.global = globalThis;
    let run = null;
    if (type !== "exports") {
      try {
        run = compile(test);
      } catch (error) {
        send({ kind: "bad-test", message: describe(error) });
        return;
      }
      if (type === "compile") {
        send({ kind: "compiled" });
        return;
      }
    }
    let namespace;
    try {
      namespace = await import(url);
    } catch (error) {
      const needs = neededElsewhere(error);
      send(needs ? { kind: "needs", name: needs } : { kind: "not-loaded", message: describe(error) });
      return;
    }
    if (type === "exports") {
      send({ kind: "exports", exports: listExports(namespace) });
      return;
    }
    // The time limit for the test starts here, so a slow download never counts against it.
    // The pause lets this message out before a test that never comes back.
    send({ kind: "loaded" });
    await new Promise((resolve) => later(resolve, 0));
    const missing = new Set();
    const started = time();
    let value;
    try {
      value = await run(asPackage(namespace, missing));
    } catch (error) {
      const ms = time() - started;
      const byPackage = thrownByPackage(error, new URL(url).host);
      if (!byPackage && missing.size && error instanceof TypeError) send({ kind: "missing", names: [...missing] });
      else if (byPackage && neededElsewhere(error)) send({ kind: "needs", name: neededElsewhere(error) });
      else send({ kind: "threw", name: String((error && error.name) || "Error"), message: describe(error), ms });
      return;
    }
    const ms = time() - started;
    try {
      const data = toData(value);
      const { length } = stringify(data);
      if (length > LONGEST_ANSWER) send({ kind: "threw", name: "TooLong", message: `an answer of ${length} characters, which is over the limit of ${LONGEST_ANSWER}. Return something smaller`, ms });
      else send({ kind: "value", value: data, ms });
    } catch (error) {
      send({ kind: "threw", name: "Unreadable", message: `an answer that could not be read (${describe(error)})`, ms });
    }
  };

  // One job per worker. Results leave through a private port, so package code that calls
  // postMessage itself is never taken for a result.
  globalThis.addEventListener("message", (event) => {
    event.stopImmediatePropagation();
    const port = event.ports[0];
    work(event.data, port.postMessage.bind(port));
  }, { once: true });
}
