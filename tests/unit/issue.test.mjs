import assert from "node:assert/strict";
import { test } from "node:test";
import { draftIssue } from "../../site/app/issue.js";
import { makeCard } from "../../site/repro-card/card.js";
import { judge, notRun, settle } from "../../site/repro-card/verdict.js";

const LINK = "https://example.org/card.html#card=abc";
const right = { kind: "value", value: true };
const wrong = { kind: "value", value: false };
const threw = (message) => ({ kind: "threw", name: "TypeError", message: `TypeError: ${message}` });

function draft(outcomes, { test: code = "return pkg.default('a-b');", expect = true, name = "thing", ...more } = {}) {
  const results = Object.entries(outcomes).map(([version, outcome]) => (outcome ? settle(version, [outcome, outcome], expect) : notRun(version)));
  const verdict = judge(results);
  const card = makeCard({ title: "It breaks", package: name, test: code, expect, results, verdict, limitMs: 2000 });
  return draftIssue({ card, results, verdict, repository: { owner: "maker", repo: "thing" }, link: LINK, latest: Object.keys(outcomes).at(-1), ...more });
}

/** The first paragraph of a draft. */
const intro = (outcomes, more) => draft(outcomes, more).body.split("\n")[0];

test("writes an issue a maintainer can act on", () => {
  const { repository, title, body, url, advice } = draft({ "1.0.0": right, "1.0.1": right, "2.0.0": threw("no") });
  assert.equal(repository, "maker/thing");
  assert.equal(title, "It breaks");
  assert.equal(advice, "");
  assert.equal(body, `The test below gives the right answer in \`thing\` 1.0.1. It stops doing so in 2.0.0.

\`\`\`js
// pkg is the package, imported from its browser build
return pkg.default('a-b');
\`\`\`

Expected \`true\`.

| Release | Test | Answer |
| --- | --- | --- |
| 1.0.0 to 1.0.1 | passes | \`gave true\` |
| 2.0.0 | fails | \`threw TypeError: no\` |

Each one that could run did so twice in a browser worker, from the builds that jsDelivr makes.

[Run this test again in your browser](${LINK})`);
  const address = new URL(url);
  assert.equal(address.origin + address.pathname, "https://github.com/maker/thing/issues/new");
  assert.deepEqual([address.searchParams.get("title"), address.searchParams.get("body")], [title, body]);
});

test("warns when the newest release is already good", () => {
  const { body, advice } = draft({ "1.0.0": right, "2.0.0": threw("no"), "3.0.0": right });
  assert.match(body, /It stops doing so in 2\.0\.0, and 3\.0\.0 gives the right answer again\./);
  assert.match(advice, /^3\.0\.0 gives the right answer, so upgrading may be all you need\./);
});

test("does not speak for a newer release that did not run", () => {
  const { advice } = draft({ "1.0.0": right, "2.0.0": wrong }, { latest: "2.4.0" });
  assert.equal(advice, "2.4.0 is out and did not run here, so try that one before you open an issue.");
});

test("tells every change, not only the first", () => {
  assert.equal(intro({ "1.0.0": right, "2.0.0": wrong, "2.0.1": right, "3.0.0": wrong, "3.1.0": wrong }),
    "The test below gives the right answer in `thing` 1.0.0. It stops doing so in 2.0.0, and 2.0.1 gives the right answer again. It stops doing so again in 3.0.0. 3.1.0, the newest release that ran, still fails.");
});

test("words a bug that was always there differently", () => {
  assert.equal(intro({ "1.0.0": wrong, "2.0.0": wrong }), "The test below fails in every release of `thing` that ran.");
  assert.equal(intro({ "1.0.0": wrong, "2.0.0": right }), "The test below fails in every release of `thing` that ran before 2.0.0, which gives the right answer.");
});

test("nothing in it can notify people, break the table or end the code", () => {
  const { body } = draft({ "1.0.0": right, "2.0.0": threw("hey @maker | see `this`\nand that") }, { test: "return '```` @maker';", name: "@maker/thing" });
  assert.ok(body.includes("| 2.0.0 | fails | ``threw TypeError: hey @maker \\| see `this` and that`` |"), body);
  assert.ok(body.includes("`````js\n") && body.includes("\n`````\n"), body);
  // What is left without its code must name nobody.
  const plain = body.replace(/^(`{3,}).*?^\1$/gms, "").replace(/(`+)[^`].*?[^`]\1(?!`)/g, "");
  assert.ok(!plain.includes("@"), plain);
});

test("shows an answer as it is, and marks where it was cut", () => {
  const { body } = draft({ "1.0.0": { kind: "value", value: "a  |" }, "2.0.0": { kind: "value", value: "a |" }, "3.0.0": { kind: "value", value: "x".repeat(400) } }, { expect: "a  |" });
  assert.ok(body.includes('Expected `"a  |"`.'), body);
  assert.ok(body.includes('| `gave "a  \\|"` |') && body.includes('| `gave "a \\|"` |'), body);
  assert.match(body, /`gave "x{194}…`/);
});

test("keeps the rows around a change when there are too many, and says what is gone", () => {
  // Every good release gives its own text, so no two rows can be joined.
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`1.0.${i}`, i < 40 ? threw(`no ${i}`) : right]));
  const { body } = draft(many);
  const rows = body.split("\n").filter((line) => /^\| 1\./.test(line));
  assert.equal(rows.length, 12);
  assert.ok(rows.some((row) => row.startsWith("| 1.0.39 | fails")) && rows.at(-1).startsWith("| 1.0.40 to 1.0.59 | passes"), rows.join("\n"));
  assert.ok(body.includes("\nRows left out of this table: 29.\n"));
});

test("says how many releases ran when not all of them did", () => {
  const { body } = draft({ "1.0.0": right, "1.0.1": null, "1.0.2": right, "2.0.0": wrong });
  assert.ok(body.includes("| 1.0.0 to 1.0.2 | passes |"));
  assert.ok(body.includes("\n3 of 4 releases were tried. Each one that could run did so twice"));
});

test("leaves out a link that opens on this computer only", () => {
  for (const link of [null, "http://127.0.0.1:8080/card.html#card=a", "http://localhost:3000/card.html#card=a", "file:///site/card.html#card=a"]) {
    assert.ok(!draft({ "1.0.0": right, "2.0.0": threw("no") }, { link }).body.includes("Run this test again"), String(link));
  }
});

test("refuses when there is no place for an issue, or too much text for a link", () => {
  const outcomes = { "1.0.0": right, "2.0.0": threw("no") };
  assert.throws(() => draft(outcomes, { repository: null }), /names no GitHub repository/);
  assert.throws(() => draft(outcomes, { repository: null, repositoryUnknown: true }), /could not look up the GitHub repository/);
  assert.throws(() => draft(outcomes, { test: `return "${"ä".repeat(3000)}";` }), /too long to put in a GitHub link/);
});

test("goes without the card's link when that would not fit", () => {
  const { body, url } = draft({ "1.0.0": right, "2.0.0": threw("no") }, { link: `${LINK}${"a".repeat(7000)}` });
  assert.ok(!body.includes("Run this test again") && url.length < 7500);
});
