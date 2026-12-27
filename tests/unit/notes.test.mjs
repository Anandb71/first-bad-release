import assert from "node:assert/strict";
import { test } from "node:test";
import { repositoryOf, usageIn } from "../../site/app/package-info.js";
import { plainText, readReleaseNotes, sectionFor } from "../../site/app/release-notes.js";
import { pretendNpm } from "./support.mjs";

const RELEASES = "https://api.github.com/repos/maker/thing/releases/tags/";
const FILES = "https://data.jsdelivr.com/v1/packages/npm/thing@1.0.4?structure=flat";
const CHANGELOG = "## 1.0.5\n- later\n\n## 1.0.4 (2026-01-02)\n\n- Says no now\n\n## 1.0.3\n- earlier\n";

test("reads the GitHub release, whatever the tag looks like", async () => {
  for (const tag of ["v1.0.4", "1.0.4", "thing%401.0.4"]) {
    pretendNpm(undefined, { [RELEASES + tag]: { body: "- Says `no` now  0a1b2c3\r\n\r\nhttps://github.com/maker/thing/compare/v1.0.3...v1.0.4", html_url: "https://github.com/x", published_at: "2026-01-02T00:00:00Z" } });
    assert.deepEqual(await readReleaseNotes("thing", "1.0.4"), {
      version: "1.0.4", found: true, text: "• Says `no` now", link: "https://github.com/x", compare: "https://github.com/maker/thing/compare/v1.0.3...v1.0.4", date: "2026-01-02",
    });
  }
});

test("falls back to the changelog in the package, then to the one in the repository", async () => {
  pretendNpm(undefined, { [FILES]: { files: [{ name: "/docs/changelog.md" }, { name: "/CHANGELOG.md" }] }, "https://cdn.jsdelivr.net/npm/thing@1.0.4/CHANGELOG.md": CHANGELOG });
  const inPackage = await readReleaseNotes("thing", "1.0.4");
  assert.deepEqual([inPackage.text, inPackage.link], ["• Says no now", "https://cdn.jsdelivr.net/npm/thing@1.0.4/CHANGELOG.md"]);
  pretendNpm(undefined, { "https://cdn.jsdelivr.net/gh/maker/thing/CHANGELOG.md": CHANGELOG });
  const inRepository = await readReleaseNotes("thing", "1.0.4");
  assert.deepEqual([inRepository.text, inRepository.link], ["• Says no now", "https://github.com/maker/thing/blob/HEAD/CHANGELOG.md"]);
});

test("says when there are no notes, and when GitHub has had enough", async () => {
  pretendNpm();
  const none = await readReleaseNotes("thing", "1.0.4");
  assert.deepEqual([none.found, none.reason], [false, "I found no notes for 1.0.4 on GitHub or in a changelog."]);
  const asked = pretendNpm(undefined, { [`${RELEASES}v1.0.4`]: 403 });
  const busy = await readReleaseNotes("thing", "1.0.4");
  assert.match(busy.reason, /60 of these questions an hour/);
  assert.equal(asked.filter((url) => url.startsWith(RELEASES)).length, 1, "a refusal is not asked again with another tag");
});

test("takes the right part of a changelog and not a neighbour's", () => {
  assert.equal(sectionFor("1.0.4", CHANGELOG), "- Says no now");
  assert.equal(sectionFor("1.0", CHANGELOG), "");
  assert.equal(sectionFor("1.0.4", "## 11.0.4\n- a\n## 1.0.40\n- b\n## 1.0.4-beta.1\n- c"), "");
  assert.equal(sectionFor("1.0.4", "# Changes\n\n## [1.0.4]\n### Fixed\n- a\n### Added\n- b\n\n## [1.0.3]\n- c"), "### Fixed\n- a\n### Added\n- b");
  assert.equal(sectionFor("1.0.4", "1.0.4 / 2026\n=====\n * a\n\n1.0.3 / 2025\n=====\n * b"), "* a");
});

test("turns markdown into plain text", () => {
  assert.equal(plainText("### Fixed\r\n\r\n* **Bold** [link](https://x.y) and `code`\r\n<!-- hidden -->\r\n---\r\n<b>tag</b>\r\n\r\n\r\n\r\nend"), "Fixed\n\n• Bold link and `code`\n\ntag\n\nend");
  assert.equal(plainText("x".repeat(2000)).length, 1501);
  assert.equal(plainText(null), "");
});

test("finds the repository however package.json writes it", () => {
  const thing = { owner: "maker", repo: "thing" };
  for (const repository of ["maker/thing", "github:maker/thing", "git+https://github.com/maker/thing.git", { url: "git@github.com:maker/thing.git" }, { url: "https://github.com/maker/thing/tree/main/packages/a" }]) {
    assert.deepEqual(repositoryOf({ repository }), thing, JSON.stringify(repository));
  }
  for (const manifest of [null, {}, { repository: "gitlab:maker/thing" }, { repository: { url: "https://gitlab.com/maker/thing" } }]) assert.equal(repositoryOf(manifest), null);
});

test("takes whole code samples from a README", () => {
  const readme = "# x\n```sh\nnpm install x\n```\n```js\nconst a = 1;\n```\ntext\n```ts\nconst b = 2;\n```\n";
  assert.equal(usageIn(readme), "const a = 1;\n\nconst b = 2;");
  assert.equal(usageIn(readme, 15), "const a = 1;");
  assert.equal(usageIn("no code"), "");
});
