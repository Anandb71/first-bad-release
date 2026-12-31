// Where the visitor's model key ends up. These tests save one with the runtime's own code, so
// a new version of the runtime that keeps it elsewhere does not go unnoticed.

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { afterEach, test } from "node:test";
import { corrected, CORRECTIONS, keepKeyInTab } from "../../site/app/key-in-tab.js";
import { deleteByokProfile, loadByokStore, saveTabByokSetup, upsertByokProfile } from "../../site/runtime/byok.js";

const KEY = "sk-this-is-not-a-real-key";
const SETUP = { name: "Mine", key: KEY, router: "https://api.example.com/v1", model: "some-model" };

/** A browser's storage in a few lines. */
function pretendStorage() {
  const items = new Map();
  return { getItem: (name) => items.get(name) ?? null, setItem: (name, value) => items.set(name, String(value)), removeItem: (name) => items.delete(name), all: () => [...items].flat().join(" ") };
}

/** A new tab on an address, under the names the runtime uses. shared is what every page on that origin can read. */
function openTab(hostname) {
  const shared = { local: pretendStorage(), cookies: new Map() };
  const session = pretendStorage();
  const document = {};
  // In a browser the cookie jar belongs to the document's kind and not to this one document.
  Object.setPrototypeOf(document, {
    get cookie() { return [...shared.cookies].map((pair) => pair.join("=")).join("; "); },
    set cookie(line) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
      if (/Max-Age=0/.test(line)) shared.cookies.delete(name);
      else shared.cookies.set(name, value);
    },
  });
  const location = new URL(`http${hostname === "localhost" ? "" : "s"}://${hostname}/first-bad-release/`);
  for (const [name, thing] of Object.entries({ localStorage: shared.local, sessionStorage: session, document, location })) {
    Object.defineProperty(globalThis, name, { configurable: true, get: () => thing });
  }
  return { shared, session };
}

afterEach(() => { for (const name of ["localStorage", "sessionStorage", "document", "location"]) delete globalThis[name]; });

/** Everything another page on the same origin could read. */
const readable = ({ local, cookies }) => `${local.all()} ${[...cookies].flat().map(decodeURIComponent).join(" ")}`;

test("left alone, the runtime puts a key where every project on the address can read it", () => {
  const { shared } = openTab("localhost");
  upsertByokProfile(SETUP);
  assert.ok(shared.local.all().includes(KEY) && readable({ local: pretendStorage(), cookies: shared.cookies }).includes(KEY));
});

test("a key stays in its tab, on the live address and on localhost", () => {
  for (const hostname of ["anandb71.github.io", "localhost"]) {
    const { shared, session } = openTab(hostname);
    assert.equal(keepKeyInTab(globalThis), true);
    const { profile: { id } } = upsertByokProfile(SETUP);
    saveTabByokSetup(SETUP);
    assert.ok(!readable(shared).includes(KEY), hostname);
    assert.ok(session.all().includes(KEY));
    assert.equal(loadByokStore().profiles[0].key, KEY, "the runtime finds it again");
    deleteByokProfile(id);
    saveTabByokSetup(null);
    assert.ok(!session.all().includes(KEY), "and can delete it");
  }
});

test("a key that an earlier visit left behind moves into the tab", () => {
  const { shared, session } = openTab("localhost");
  upsertByokProfile(SETUP);
  assert.equal(keepKeyInTab(globalThis), true);
  assert.ok(!readable(shared).includes(KEY));
  assert.ok(session.all().includes(KEY));
  assert.equal(loadByokStore().profiles[0].key, KEY);
  // The page loads again after a key is saved. What the tab has by then is newer.
  assert.equal(keepKeyInTab(globalThis), true);
  assert.equal(loadByokStore().profiles[0].key, KEY);
});

test("says so when the browser does not allow it, and has nothing to say when nothing can be stored", () => {
  // A window whose localStorage cannot be replaced.
  const locked = Object.defineProperties({}, { localStorage: { get: pretendStorage }, sessionStorage: { get: pretendStorage }, document: { value: { cookie: "" } } });
  assert.equal(keepKeyInTab(locked), false);
  const closed = { get sessionStorage() { throw new Error("SecurityError"); } };
  assert.equal(keepKeyInTab(closed), true);
});

test("the runtime still says the sentences the page corrects, and no others about where a key is kept", async () => {
  const runtime = new URL("../../site/runtime/", import.meta.url);
  const files = (await readdir(runtime)).filter((name) => name.endsWith(".js"));
  const said = (await Promise.all(files.map((name) => readFile(new URL(name, runtime), "utf8")))).join("\n");
  for (const [wrong, right] of CORRECTIONS) {
    assert.ok(said.includes(wrong), wrong);
    assert.equal(corrected(`Before. ${wrong} After.`), `Before. ${right} After.`);
    assert.match(right, /in this tab and (?:is|are) gone when you close it\.$/);
  }
  assert.doesNotMatch(corrected(said), /(?:saved|kept|stored|remembered) in this browser|localhost ports/i);
});
