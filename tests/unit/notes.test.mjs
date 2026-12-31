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

test("where packages share a repository, the notes of this package come first", async () => {
  const manifest = { "https://cdn.jsdelivr.net/npm/thing@1.0.4/package.json": { repository: { url: "git+https://github.com/maker/thing.git", directory: "packages/thing" } } };
  const plain = { [`${RELEASES}v1.0.4`]: { body: "- The other package says yes", html_url: "https://github.com/x", published_at: "2026-01-02T00:00:00Z" } };
  const own = { [`${RELEASES}thing%401.0.4`]: { body: "- Says no now", html_url: "https://github.com/y", published_at: "2026-01-02T00:00:00Z" } };
  const inPackage = { [FILES]: { files: [{ name: "/CHANGELOG.md" }] }, "https://cdn.jsdelivr.net/npm/thing@1.0.4/CHANGELOG.md": CHANGELOG };
  const read = async (pages) => {
    pretendNpm(undefined, { ...manifest, ...pages });
    const { text, remark = "" } = await readReleaseNotes("thing", "1.0.4");
    return [text, remark];
  };
  assert.deepEqual(await read({ ...plain, ...own, ...inPackage }), ["• Says no now", ""]);
  assert.deepEqual(await read({ ...plain, ...inPackage }), ["• Says no now", ""]);
  assert.deepEqual(await read(plain), ["• The other package says yes", "These notes are for the whole repository, which holds other packages too."]);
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

test("reads the version a heading is about, not one it only mentions", () => {
  const compare = (from, to) => `[${to}](https://github.com/maker/thing/compare/v${from}...v${to}) (2026-01-02)`;
  // The heading of 1.0.5 names 1.0.4 in its link.
  assert.equal(sectionFor("1.0.4", `## ${compare("1.0.4", "1.0.5")}\n- later\n\n## ${compare("1.0.3", "1.0.4")}\n- mine`), "- mine");
  assert.equal(sectionFor("1.0.4", `## ${compare("1.0.4", "1.0.5")}\n- later`), "");
  // Patch releases one level below the minor ones, as standard-version writes them.
  assert.equal(sectionFor("1.1.0", `## ${compare("1.0.4", "1.1.0")}\n### Features\n- mine\n\n### ${compare("1.0.3", "1.0.4")}\n- earlier`), "### Features\n- mine");
  assert.equal(sectionFor("1.0.4", "## Changes from 1.0.4 to 1.0.5\n- later"), "");
  assert.equal(sectionFor("1.0.4", "## other@1.0.4\n- not mine\n## thing@1.0.4\n- mine", "thing"), "- mine");
  for (const heading of ["v1.0.4", "[1.0.4] - 2026-01-02", "Version 1.0.4", "2026-01-02, Version 1.0.4 (Stable)", "thing 1.0.4", "`thing@1.0.4`", "**1.0.4**: needs Node 12.20.0"]) {
    assert.equal(sectionFor("1.0.4", `# Changes\n\n## ${heading}\n- mine\n\n## 1.0.3\n- earlier`, "thing"), "- mine", heading);
  }
});

test("turns markdown into plain text", () => {
  assert.equal(plainText("### Fixed\r\n\r\n* **Bold** [link](https://x.y) and `code`\r\n<!-- hidden -->\r\n---\r\n<b>tag</b>\r\n\r\n\r\n\r\nend"), "Fixed\n\n• Bold link and `code`\n\ntag\n\nend");
  assert.equal(plainText("Gives `Promise<string>` now. See <https://x.y/1>.<br/>"), "Gives `Promise<string>` now. See https://x.y/1.");
  assert.equal(plainText("x".repeat(2000)).length, 1501);
  assert.equal(plainText(null), "");
});

test("no notes can make the page hang", () => {
  const hostile = ["[", "![", "[](", "<a", "<a ", "<!--", "**", "**a", "__a**", "#", "# ", "- ", "-", "=", " ", "\t", " a", " \n", " 0a", "(", "0a1b2c3 ", "https://github.com/", "https://github.com/a/b/compare/", "a@", "1.0.4 ", "\n#", "\n"];
  // The fastest of three tries, so a busy computer does not fail the test.
  const timed = (work) => Math.min(...[1, 2, 3].map(() => {
    const started = performance.now();
    work();
    return performance.now() - started;
  }));
  for (const piece of hostile) {
    for (const [before, after] of [["", ""], ["x", "y"], ["# ", " 1.0.4"], ["# 1.0.4\n", "\n# 1.0.3"]]) {
      // One text that is read to its end, and one that is much too long.
      for (const length of [19000, 200000]) {
        const text = `${before}${piece.repeat(Math.ceil(length / piece.length))}${after}`;
        const took = timed(() => [plainText(text), plainText(sectionFor("1.0.4", text, "thing"))]);
        // A pattern that goes back over the text again and again needs several times as long.
        assert.ok(took < 100, `${Math.round(took)} ms for ${JSON.stringify(before + piece)} and so on`);
      }
    }
  }
});

test("finds the repository however package.json writes it", () => {
  const thing = { owner: "maker", repo: "thing" };
  for (const repository of ["maker/thing", "github:maker/thing", "git+https://github.com/maker/thing.git", { url: "git@github.com:maker/thing.git" }]) {
    assert.deepEqual(repositoryOf({ repository }), { ...thing, shared: false }, JSON.stringify(repository));
  }
  for (const repository of [{ url: "https://github.com/maker/thing/tree/main/packages/a" }, { url: "git+https://github.com/maker/thing.git", directory: "packages/a" }]) {
    assert.deepEqual(repositoryOf({ repository }), { ...thing, shared: true }, JSON.stringify(repository));
  }
  for (const manifest of [null, {}, { repository: "gitlab:maker/thing" }, { repository: { url: "https://gitlab.com/maker/thing" } }]) assert.equal(repositoryOf(manifest), null);
});

test("takes whole code samples from a README", () => {
  const readme = "# x\n```sh\nnpm install x\n```\n```js\nconst a = 1;\n```\ntext\n```ts\nconst b = 2;\n```\n";
  assert.equal(usageIn(readme), "const a = 1;\n\nconst b = 2;");
  assert.equal(usageIn(readme, 15), "const a = 1;");
  assert.equal(usageIn("no code"), "");
});
