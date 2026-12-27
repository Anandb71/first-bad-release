import assert from "node:assert/strict";
import { test } from "node:test";
import { draftIssue } from "../../site/app/issue.js";
import { makeCard } from "../../site/repro-card/card.js";
import { judge, settle } from "../../site/repro-card/verdict.js";

const LINK = "https://example.org/card.html#card=abc";
const right = { kind: "value", value: true };
const threw = (message) => ({ kind: "threw", name: "TypeError", message: `TypeError: ${message}` });

function draft(outcomes, { test: code = "return pkg.default('a-b');", ...more } = {}) {
  const results = Object.entries(outcomes).map(([version, outcome]) => settle(version, [outcome, outcome], true));
  const verdict = judge(results);
  const card = makeCard({ title: "It breaks", package: "thing", test: code, expect: true, results, verdict, limitMs: 2000 });
  return draftIssue({ card, results, verdict, repository: { owner: "maker", repo: "thing" }, link: LINK, ...more });
}

test("writes an issue a maintainer can act on", () => {
  const { repository, title, body, url, advice } = draft({ "1.0.0": right, "1.0.1": right, "2.0.0": threw("no") });
  assert.equal(repository, "maker/thing");
  assert.equal(title, "It breaks");
  assert.equal(advice, "");
  assert.equal(body, `The test below gives the right answer in thing 1.0.1 and stops doing so in 2.0.0.

\`\`\`js
// pkg is the package, imported from its browser build
return pkg.default('a-b');
\`\`\`

Expected \`true\`.

| Release | Test | Answer |
| --- | --- | --- |
| 1.0.0 to 1.0.1 | passes | \`gave true\` |
| 2.0.0 | fails | \`threw TypeError: no\` |

Every release ran twice in a browser worker, from the builds that jsDelivr makes.

[Run this test again in your browser](${LINK})`);
  const address = new URL(url);
  assert.equal(address.origin + address.pathname, "https://github.com/maker/thing/issues/new");
  assert.deepEqual([address.searchParams.get("title"), address.searchParams.get("body")], [title, body]);
});

test("warns when the newest release is already good", () => {
  const { body, advice } = draft({ "1.0.0": right, "2.0.0": threw("no"), "3.0.0": right });
  assert.match(body, /stops doing so in 2\.0\.0\. 3\.0\.0 gives the right answer again\./);
  assert.match(advice, /^3\.0\.0 gives the right answer, so upgrading may be all you need\./);
});

test("words a bug that was always there differently", () => {
  assert.match(draft({ "1.0.0": { kind: "value", value: 1 }, "2.0.0": { kind: "value", value: 1 } }).body, /^The test below fails in every release of thing that could run\./);
  assert.match(draft({ "1.0.0": { kind: "value", value: 1 }, "2.0.0": right }).body, /^The test below fails in every release of thing that could run before 2\.0\.0\./);
});

test("nothing in an answer can notify people, break the table or end the code", () => {
  const { body } = draft({ "1.0.0": right, "2.0.0": threw("hey @maker | see `this`\nand that") }, { test: "return '```';" });
  assert.ok(body.includes("| 2.0.0 | fails | `threw TypeError: hey @maker \\| see 'this' and that` |"), body);
  assert.ok(body.includes("````js\n"));
});

test("leaves out a link that opens on this computer only", () => {
  for (const link of [null, "http://127.0.0.1:8080/card.html#card=a", "http://localhost:3000/card.html#card=a", "file:///site/card.html#card=a"]) {
    assert.ok(!draft({ "1.0.0": right, "2.0.0": threw("no") }, { link }).body.includes("Run this test again"), String(link));
  }
});

test("refuses when there is no place for an issue, or too much text for a link", () => {
  const outcomes = { "1.0.0": right, "2.0.0": threw("no") };
  assert.throws(() => draft(outcomes, { repository: null }), /names no GitHub repository/);
  assert.throws(() => draft(outcomes, { test: `return "${"ä".repeat(3000)}";` }), /too long to put in a GitHub link/);
});
