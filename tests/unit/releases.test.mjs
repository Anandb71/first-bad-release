import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPackageName, checkVersion, compareVersions, fetchReleases, fileUrl, moduleUrl, orderReleases, withinRange } from "../../site/repro-card/releases.js";

test("accepts real package names and nothing that could change a URL", () => {
  for (const name of ["ms", "escape-string-regexp", "@sindresorhus/slugify", "lodash.merge", "JSONStream"]) assert.equal(checkPackageName(` ${name} `), name);
  for (const name of ["", "  ", "../secret", "a/b", "@scope", "@scope/", "a b", "x?y", "x#y", "x@1.0.0", "http://a.b", ".hidden", "x".repeat(215)]) assert.throws(() => checkPackageName(name), Error, name);
});

test("reads versions and rejects tags and ranges", () => {
  assert.equal(checkVersion("v1.2.3"), "1.2.3");
  assert.equal(checkVersion("1.0.0-beta.1"), "1.0.0-beta.1");
  for (const version of ["latest", "^1.0.0", "1.2", "1.2.3/../x", ""]) assert.throws(() => checkVersion(version), Error, version);
});

test("orders versions the way semver does", () => {
  const ordered = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0", "1.0.2", "1.0.10", "1.2.0", "2.0.0", "10.0.0"];
  assert.deepEqual([...ordered].reverse().sort(compareVersions), ordered);
});

test("leaves prereleases out, unless there is nothing else", () => {
  assert.deepEqual(orderReleases(["2.0.0", "2.0.0-rc.1", "1.0.0", "1.0.0"]), ["1.0.0", "2.0.0"]);
  assert.deepEqual(orderReleases(["1.0.0-b", "1.0.0-a"]), ["1.0.0-a", "1.0.0-b"]);
});

test("keeps a range, with both ends in it", () => {
  const versions = ["1.0.0", "1.1.0", "2.0.0", "3.0.0"];
  assert.deepEqual(withinRange(versions, "1.1.0", "2.0.0"), ["1.1.0", "2.0.0"]);
  assert.deepEqual(withinRange(versions, "", "1.5.0"), ["1.0.0", "1.1.0"]);
  assert.deepEqual(withinRange(versions, "2.0.0", ""), ["2.0.0", "3.0.0"]);
});

test("builds jsDelivr addresses", () => {
  assert.equal(moduleUrl("@scope/name", "1.2.3"), "https://cdn.jsdelivr.net/npm/@scope/name@1.2.3/+esm");
  assert.equal(fileUrl("ms", "2.1.3", "package.json"), "https://cdn.jsdelivr.net/npm/ms@2.1.3/package.json");
});

const answer = (status, body = {}) => async () => ({ status, ok: status === 200, json: async () => body });

test("lists releases oldest first and counts what it left out", async () => {
  const versions = ["2.0.0", "2.0.0-beta.1", "1.10.0", "1.9.0"].map((version) => ({ version }));
  assert.deepEqual(await fetchReleases("thing", { fetch: answer(200, { versions }) }), {
    name: "thing", latest: "2.0.0", versions: ["1.9.0", "1.10.0", "2.0.0"], prereleases: 1,
  });
});

test("explains in plain words why there is no list", async () => {
  await assert.rejects(fetchReleases("nope", { fetch: answer(404) }), /npm has no package called "nope"/);
  await assert.rejects(fetchReleases("busy", { fetch: answer(503) }), /jsDelivr answered 503/);
  await assert.rejects(fetchReleases("empty", { fetch: answer(200, { versions: [] }) }), /no usable releases/);
  await assert.rejects(fetchReleases("offline", { fetch: async () => { throw new TypeError("Failed to fetch"); } }), /Could not reach jsDelivr/);
});
