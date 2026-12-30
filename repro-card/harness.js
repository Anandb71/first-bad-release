// The code that runs inside the sandbox's worker, next to the package and the test.
//
// runner.js turns this function into text and hands it to sandbox.html, which starts a
// fresh worker from it for every single run. So it has to stand on its own: nothing from
// outside the function exists in there.

/** pageNames: the globals of a web page, which sandbox.html looks up in its own window. */
export function harness(pageNames) {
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
  const ELSEWHERE = new Set([...pageNames, "process", "global", "Buffer", "require", "module", "exports", "__dirname", "__filename", "setImmediate", "clearImmediate", "SharedArrayBuffer"]);
  // A page has these as well, but whoever trips over one forgot to declare a variable.
  for (const word of ["name", "status", "event", "length", "top", "parent", "open", "close", "closed", "print", "stop", "find", "focus", "blur", "external", "frames"]) ELSEWHERE.delete(word);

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
   * for CommonJS, where every name sits on the default export.
   *
   * asked keeps what the test looked for in vain, so a renamed export is not mistaken for a
   * bug: the names in missing, and in stuck whether the last look was such a one.
   */
  const asPackage = (namespace, asked) => {
    const main = mainOf(namespace);
    const places = [namespace, namespace.default, main].filter(canHoldNames);
    const holderOf = (name) => places.find((place) => name in place);
    const lookFor = (name, found) => {
      asked.stuck = !found;
      if (!found) asked.missing.add(name);
    };
    const read = (name) => {
      const holder = name === "default" && main !== undefined ? { default: main } : holderOf(name);
      // "then" is what await looks for, not the test.
      if (holder || (typeof name === "string" && name !== "then" && name !== "toJSON")) lookFor(name, Boolean(holder));
      return holder?.[name];
    };
    const needsMain = () => {
      if (typeof main === "function") return main;
      lookFor("default", main !== undefined);
      throw new TypeError("pkg is not a function here. Call one of its exports, such as pkg.default(...) or pkg.name(...).");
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

  /**
   * The exports a test could not do without and this release does not have. text is the error
   * the test ran into, or an answer that speaks of one.
   *
   * A test may look for one export and fall back on another, and then the answer counts. So a
   * missing name is only to blame when the error names it, or when the test looked for
   * nothing else after it. A missing export is undefined, so an error about null is not its
   * doing either.
   */
  const lacking = (asked, test, main, text) => {
    const missing = new Map(Array.from(asked.missing, (name) => [name, name]));
    let { stuck } = asked;
    // What a test takes from pkg.default is out of sight, so those names come from its code.
    for (const [, one, several] of test.matchAll(/\bpkg\.default\.([\w$]+)|\{([^{}]*)\}\s*=\s*pkg\.default\b/g)) {
      for (const name of (one ?? several).split(",").map((part) => part.split(/[:=]/)[0].trim())) {
        if (!name || !canHoldNames(main) || name in main) continue;
        if (!missing.has(name)) missing.set(name, `default.${name}`);
        stuck = true;
      }
    }
    const [, named] = /([\w$]+) is not a (?:function|constructor)/.exec(text) || [];
    if (missing.has(named)) return [missing.get(named)];
    return stuck && !/\b(?:of|is|object) null\b|\bnull is\b/.test(text) ? [...missing.values()] : [];
  };

  /** Whether an error came out of the package's own code, by the first line of its stack. */
  const thrownByPackage = (error, host) => {
    const stack = String((error && error.stack) || "");
    const header = `${error && error.name}: ${error && error.message}`;
    const lines = (stack.startsWith(header) ? stack.slice(header.length) : stack).split("\n");
    return (lines.find((line) => /^\s+at\s|@/.test(line)) || "").includes(host);
  };

  /** The global of a page or of Node that an error says is missing here, or "". */
  const neededElsewhere = (error) => {
    const { message } = error || {};
    const [, name] = (error instanceof ReferenceError && /^(?:Can't find variable: )?([\w$]+)(?: is not defined)?$/.exec(message))
      || (error instanceof TypeError && /\b(?:window|self|globalThis|global)\.([\w$]+) is not a (?:function|constructor)/.exec(message)) || [];
    return name && ELSEWHERE.has(name) ? name : "";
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
    const asked = { missing: new Set(), stuck: false };
    const lacks = (text) => lacking(asked, test, mainOf(namespace), text);
    const started = time();
    let value;
    try {
      value = await run(asPackage(namespace, asked));
    } catch (error) {
      const ms = time() - started;
      const byPackage = thrownByPackage(error, new URL(url).host);
      const needs = byPackage && neededElsewhere(error);
      const names = !byPackage && error instanceof TypeError ? lacks(error.message) : [];
      if (needs) send({ kind: "needs", name: needs });
      else if (names.length) send({ kind: "missing", names });
      else send({ kind: "threw", name: String((error && error.name) || "Error"), message: describe(error), ms });
      return;
    }
    const ms = time() - started;
    try {
      const data = toData(value);
      const text = stringify(data);
      // A test that catches errors may hand over the one about a missing export as its answer.
      const names = /TypeError|is not a (?:function|constructor)/.test(text) ? lacks(text) : [];
      if (names.length) send({ kind: "missing", names });
      else if (text.length > LONGEST_ANSWER) send({ kind: "threw", name: "TooLong", message: `an answer of ${text.length} characters, which is over the limit of ${LONGEST_ANSWER}. Return something smaller`, ms });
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
