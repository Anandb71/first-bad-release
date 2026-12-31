import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { checkCard } from "../../maintainer/app/check-card.js";
import { refuseMissing, refuseUnreadable } from "../../maintainer/app/decide.js";
import { telltales } from "../../maintainer/app/look-closer.js";
import { writeReply } from "../../maintainer/app/reply.js";
import { SAMPLES } from "../../maintainer/app/samples.js";
import { Bench } from "../../site/app/bench.js";
import { EXAMPLES } from "../../site/app/examples.js";
import { readCard } from "../../site/repro-card/card.js";
import { patch, pretendNpm, PretendRunner, value } from "./support.mjs";

const read = (more) => readCard({
  format: "repro-card/1", title: "It says no", package: "thing", test: "return pkg.default();", expect: true, made: "2026-12-27T10:00:00.000Z", runs: 2, limitMs: 2000,
  answers: Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`1.0.${index}`, { value: index < 4 }])), ...more,
});

/** The reply to a card on a desk where thing behaves like this. */
async function replyTo(answer, card = read()) {
  pretendNpm();
  const { decision, replay } = await checkCard(new Bench({ runner: new PretendRunner(answer) }), card);
  return writeReply(decision, replay);
}

test("the reply to an accepted card says what the desk saw", async () => {
  assert.equal(await replyTo((version) => value(patch(version) < 4)), `Thank you for the repro card. I ran it again, and the bug shows up here too.

| \`thing\` | |
| --- | --- |
| The card says | 1.0.4 broke it. It is still broken in 1.0.9. |
| I see | 1.0.4 broke it. It is still broken in 1.0.9. |`);
});

test("the reply to a refused card says what is different and what would help", async () => {
  assert.equal(await replyTo((version) => value(patch(version) < 6)), `Thank you for the repro card. I ran it again and cannot accept it. The releases do not give the answers on this card.

| \`thing\` | |
| --- | --- |
| The card says | 1.0.4 broke it. It is still broken in 1.0.9. |
| I see | 1.0.6 broke it. It is still broken in 1.0.9. |
| Not the same here | 1.0.4, 1.0.5 |

Please run the test again on https://anandb71.github.io/first-bad-release/ and send me the new card.`);
  assert.match(await replyTo(() => ({ kind: "needs", name: "document" })), /cannot accept it\. This card cannot run here\.[^]*That is a limit of the tool and says nothing against your report\./);
});

test("the reply to a card that was not run does not claim that it was", async () => {
  const never = await replyTo(() => value(true), read({ answers: { "1.0.0": { value: false } } }));
  assert.match(never, /^Thank you for the repro card\. I cannot accept it\. Nothing on this card shows that the test can pass\./);
  assert.doesNotMatch(never, /ran it again/);
  assert.match(writeReply(refuseUnreadable("This is not a repro card.")), /This is not a repro card\.\n\nPlease send the card's link or its file\./);
});

test("a package named like a person does not call that person on GitHub", () => {
  const reply = writeReply(refuseMissing('npm has no package called "@someone/thing".'));
  assert.match(reply, /`@someone\/thing`/);
  assert.doesNotMatch(reply.replace(/`[^`]*`/g, ""), /@/);
});

test("every reason to refuse a card comes with a next step for the reporter", async () => {
  const source = await readFile(new URL("../../maintainer/app/decide.js", import.meta.url), "utf8");
  const reasons = [...new Set(Array.from(source.matchAll(/refused\("([a-z-]+)"/g), ([, reason]) => reason))];
  assert.equal(reasons.length, 11);
  // A card for another project needs nothing but the reason itself.
  for (const reason of reasons.filter((one) => one !== "other-package")) {
    assert.equal(writeReply({ accepted: false, reason, headline: "No.", detail: "Because." }).split("\n\n").length, 3, reason);
  }
});

test("points at tests that could find out which release they run on", () => {
  const odd = {
    "return pkg.version === '2.0.0';": ["a version number", "version"],
    "try { pkg.f(); } catch (error) { return error.stack.includes('2.0'); }": ["stack"],
    "return performance.getEntriesByType('resource').length;": ["performance"],
    "return pkg.default.toString().length;": ["the source text of a function"],
    "return String(pkg.default).length;": ["the source text of a function"],
    "return `${pkg.default}`.length;": ["the source text of a function"],
    "return (await import('https://cdn.jsdelivr.net/npm/thing/package.json')).default;": ["import"],
    "return new Function('return 1')();": ["code hidden in text"],
    "return self['\\x65val']('1');": ["code hidden in text"],
  };
  for (const [test_, words] of Object.entries(odd)) assert.deepEqual(telltales(test_), words, test_);
  for (const plain of ["return pkg.default(999999);", "return String(pkg.default(1));", "return `${pkg.default(1)} kB`;", ...EXAMPLES.map((one) => one.test), ...SAMPLES.map((one) => one.card.test)]) assert.deepEqual(telltales(plain), [], plain);
});
