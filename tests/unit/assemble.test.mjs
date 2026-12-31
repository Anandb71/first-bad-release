import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { DESK, REPORTER } from "../../site/app/sites.js";
import { assemble, importsOf } from "../../tools/assemble.mjs";
import { serve, serveBoth } from "../../tools/serve.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
let folder;
let files;

const filesIn = async (from) => (await readdir(from, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.relative(from, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/")).sort();

before(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), "can-reproduce-"));
  await assemble(folder);
  files = await filesIn(folder);
});
after(() => rm(folder, { recursive: true, force: true }));

test("the folder for the host has every file that its own files ask for", async () => {
  for (const name of files) {
    const file = path.join(folder, name);
    if (name.endsWith(".js") && !name.startsWith("runtime/")) {
      for (const wanted of importsOf(await readFile(file, "utf8"), file)) {
        assert.ok(existsSync(wanted) && wanted.startsWith(folder), `${name} imports ${path.relative(folder, wanted)}`);
      }
    }
    if (name.endsWith(".html")) {
      for (const [, , address] of (await readFile(file, "utf8")).matchAll(/\b(href|src)="([^"#:]+)"/g)) {
        assert.ok(existsSync(path.resolve(path.dirname(file), address)), `${name} asks for ${address}`);
      }
    }
  }
  for (const needed of ["index.html", "agent-manifest.json", "links.json", "can_reproduce.network.json", "bridge/action-bridge.html", "bridge/bridge-actions.js", "repro-card/sandbox.html", "runtime/index.js", ".well-known/nsdeploy.json", "vercel.json", "LICENSE.txt", "runtime/LICENSE.txt"]) {
    assert.ok(files.includes(needed), needed);
  }
});

test("what the two sites share is the same in both, and the reporter's own pages stay behind", async () => {
  const same = files.filter((name) => existsSync(path.join(ROOT, "site", name)) && !existsSync(path.join(ROOT, "maintainer", name)));
  for (const name of same) assert.deepEqual(await readFile(path.join(folder, name)), await readFile(path.join(ROOT, "site", name)), name);
  assert.ok(same.length > 50 && same.includes("repro-card/verdict.js") && same.includes("app/key-in-tab.js"));
  for (const other of ["app/lab.js", "card.html", "first_bad_release.hocon", "README.md"]) assert.ok(!files.includes(other), other);
});

test("putting it together again clears out old files, and keeps the link to the host", async () => {
  const again = path.join(folder, "..", `${path.basename(folder)}-again`);
  try {
    await mkdir(path.join(again, ".vercel"), { recursive: true });
    await mkdir(path.join(again, "old"), { recursive: true });
    await writeFile(path.join(again, ".vercel", "project.json"), "{}");
    await writeFile(path.join(again, "old", "page.html"), "gone");
    await assemble(again);
    assert.deepEqual((await filesIn(again)).filter((name) => !name.startsWith(".vercel/")), files);
    assert.ok(existsSync(path.join(again, ".vercel", "project.json")));
  } finally {
    await rm(again, { recursive: true, force: true });
  }
});

test("the server finds a site under its path, sends everyone there, and never leaves its folder", async () => {
  const { url, close } = await serve({ at: "/first-bad-release/", swap: [["First Bad Release", "Something Else"]] });
  try {
    const { origin } = new URL(url);
    const root = await fetch(`${origin}/card.html?x=1`, { redirect: "manual" });
    assert.deepEqual([root.status, root.headers.get("location")], [302, "/first-bad-release/card.html?x=1"]);
    const page = await fetch(url);
    const text = await page.text();
    assert.ok(text.includes("Something Else") && !text.includes("First Bad Release"));
    assert.equal(Number(page.headers.get("content-length")), Buffer.byteLength(text));
    assert.equal((await fetch(url, { method: "HEAD" })).headers.get("content-length"), page.headers.get("content-length"));
    for (const away of ["..%2f..%2fpackage.json", "%2e%2e/package.json", "nothing.html", "%00"]) assert.equal((await fetch(url + away)).status, 404, away);
    assert.equal((await fetch(url, { method: "POST" })).status, 405);
  } finally {
    await close();
  }
});

test("on this computer the two sites have an origin each and only know each other", async () => {
  const sites = await serveBoth({ folder });
  try {
    assert.match(sites.reporter.url, /^http:\/\/127\.0\.0\.1:\d+\/first-bad-release\/$/);
    assert.match(sites.desk.url, /^http:\/\/localhost:\d+\/$/);
    const [here, there] = [sites.reporter.url, sites.desk.url].map((address) => new URL(address).origin);
    const manifestOf = async (site) => (await fetch(`${site}agent-manifest.json`)).json();
    assert.ok((await manifestOf(sites.reporter.url)).allowed_peers.includes(there));
    assert.deepEqual((await manifestOf(sites.desk.url)).allowed_peers, [here]);
    for (const [site, names] of [[sites.reporter.url, await filesIn(path.join(ROOT, "site"))], [sites.desk.url, files]]) {
      for (const name of names.filter((one) => /\.(?:html|js|json)$/.test(one))) {
        const text = await (await fetch(site + name)).text();
        for (const live of [REPORTER.home, DESK.home]) assert.ok(!text.includes(new URL(live).origin), `${name} still speaks of ${live}`);
      }
      assert.ok((await (await fetch(site)).text()).includes(`frame-src 'self' https: ${here} ${there};`));
    }
  } finally {
    await sites.close();
  }
});
