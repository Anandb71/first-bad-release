import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { canMakeCard, cardFileName, cardLink, compareWithCard, LONGEST_LINK, makeCard, packCard, readCard, unpackCard, writeCard } from "../../site/repro-card/card.js";
import { judge, notRun, settle, tell } from "../../site/repro-card/verdict.js";

const PAGE = "http://127.0.0.1:8080/card.html";
const TEST = "return pkg.default('a-b');";
const pass = { kind: "value", value: true };
const fail = { kind: "threw", name: "SyntaxError", message: "SyntaxError: Invalid escape" };

function sweep(outcomes, expect = true) {
  const results = Object.entries(outcomes).map(([version, outcome]) => (outcome ? settle(version, [outcome, outcome], expect) : notRun(version)));
  return { results, verdict: judge(results) };
}

const card = (outcomes = { "1.0.5": pass, "2.0.0": fail, "3.0.0": pass }, more = {}) => makeCard({
  title: "Escaped hyphens are rejected", package: "escape-string-regexp", test: TEST, expect: true, limitMs: 2000, made: new Date("2026-12-27T00:00:00Z"), ...sweep(outcomes), ...more,
});

test("a card travels in a link and comes back whole", async () => {
  const outcomes = {
    "1.0.0": pass, "1.0.1": { kind: "missing", names: ["parse"] }, "1.0.2": { kind: "needs", name: "document" }, "1.0.3": { kind: "not-loaded", message: "jsDelivr has no such release." },
    "2.0.0": fail, "2.0.1": { kind: "timeout", ms: 2000 }, "2.0.2": { kind: "value", value: "naïve ✓ 😀" }, "2.0.3": null, "3.0.0": pass,
  };
  const made = card(outcomes);
  const link = await cardLink(made, PAGE);
  const url = new URL(link);
  assert.equal(url.search, "", "nothing of the card is sent to a server");
  const read = await unpackCard(url.hash.slice("#card=".length));
  assert.deepEqual(read.card, made);
  const { results, verdict } = sweep(outcomes);
  assert.deepEqual(read.results, results);
  assert.deepEqual(read.verdict, verdict);
});

test("a card travels as a file and comes back whole", () => {
  const made = card();
  assert.deepEqual(readCard(writeCard(made)).card, made);
  assert.equal(cardFileName(made), "escape-string-regexp.repro-card.json");
  assert.equal(cardFileName({ package: "@scope/name" }), "scope-name.repro-card.json");
});

test("the example cards in this repository open and say what the README says", async () => {
  const folder = new URL("../../examples/", import.meta.url);
  const said = {};
  for (const file of await readdir(folder)) {
    const { card: example, verdict } = readCard(await readFile(new URL(file, folder), "utf8"));
    assert.equal(cardFileName(example), file);
    said[example.package] = tell(verdict).headline;
  }
  assert.deepEqual(said, {
    "escape-string-regexp": "2.0.0 broke it. 3.0.0 fixed it.",
    "pretty-bytes": "7.1.2 broke it. It is still broken in 7.2.0.",
  });
});

test("the verdict comes from the answers, whatever else a card claims", () => {
  const claims = { ...card(), verdict: { status: "first-bad", firstBad: "9.9.9" }, headline: "9.9.9 broke it" };
  const read = readCard(claims);
  assert.equal(read.verdict.firstBad, "2.0.0");
  assert.equal("verdict" in read.card, false);
});

test("only a bug gets a card", () => {
  for (const outcomes of [{ "1.0.0": pass }, { "1.0.0": fail }, { "1.0.0": { kind: "not-loaded", message: "" } }]) {
    const { verdict } = sweep(outcomes);
    assert.equal(canMakeCard(verdict), false);
    assert.throws(() => card(outcomes), /no bug to put on a card/);
  }
  assert.equal(canMakeCard(sweep({ "1.0.0": { kind: "value", value: false } }).verdict), true);
  assert.equal(canMakeCard(null), false);
});

test("a card from a stranger is checked in every part", () => {
  const good = card();
  const bad = [
    ["not json", /not a repro card/],
    ["[]", /not a repro card/],
    ["null", /not a repro card/],
    [{ ...good, format: "repro-card/2" }, /can only read repro-card\/1/],
    [{ ...good, package: "../../evil" }, /not an npm package name/],
    [{ ...good, title: "" }, /no title/],
    [{ ...good, title: "x".repeat(201) }, /title on this card is too long/],
    [{ ...good, test: 42 }, /no test/],
    [{ ...good, test: "x".repeat(8001) }, /test on this card is too long/],
    [{ ...good, expect: undefined }, /what the right answer is/],
    [{ ...good, expect: "x".repeat(4001) }, /right answer on this card is too long/],
    [{ ...good, answers: {} }, /no answers/],
    [{ ...good, answers: { latest: { value: 1 } } }, /not a version/],
    [{ ...good, answers: { "1.0.0": { value: true }, "1.0.1": "fine" } }, /cannot read what this card says about 1\.0\.1/],
    [{ ...good, answers: Object.fromEntries(Array.from({ length: 3001 }, (_, i) => [`1.0.${i}`, null])) }, /more releases than I can show/],
    ["x".repeat(1_000_001), /too large/],
  ];
  for (const [input, reason] of bad) assert.throws(() => readCard(input), reason);
});

test("odd numbers on a card are pulled back into range", () => {
  const read = readCard({ ...card(), runs: 1e9, limitMs: 1e9, made: "yesterday" }).card;
  assert.deepEqual([read.runs, read.limitMs, read.made], [10, 10000, null]);
});

test("a link that was cut off, or that unpacks into something huge, is refused", async () => {
  const packed = await packCard(card());
  await assert.rejects(unpackCard(packed.slice(0, -10)), /cut off/);
  await assert.rejects(unpackCard("not*base64"), /cut off/);
  const bomb = await packCard({ ...card(), test: "x".repeat(5_000_000) });
  assert.ok(bomb.length < 10_000);
  await assert.rejects(unpackCard(bomb), /too large/);
});

test("a link with a wrong letter in it is refused, and never opens as another card", async () => {
  const made = card();
  const packed = await packCard(made);
  let refused = 0;
  for (let at = 0; at < packed.length; at += 1) {
    const wrong = `${packed.slice(0, at)}${packed[at] === "A" ? "B" : "A"}${packed.slice(at + 1)}`;
    // The last letter can carry bits that mean nothing. Then it is still the same card.
    await unpackCard(wrong).then((read) => assert.deepEqual(read.card, made), (error) => {
      assert.match(error.message, /changed on the way/);
      refused += 1;
    });
  }
  assert.ok(refused >= packed.length - 1, `${refused} of ${packed.length} refused`);
});

test("a card too long for a link says so with null", async () => {
  // Random text does not compress, so this one cannot fit.
  const noise = Array.from({ length: LONGEST_LINK }, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join("");
  assert.equal(await cardLink({ ...card(), test: noise }, PAGE), null);
});

test("a rerun with the same results confirms the card, and new releases are listed apart", () => {
  const before = { "1.0.5": pass, "2.0.0": fail, "3.0.0": pass };
  const again = compareWithCard(sweep(before), sweep({ ...before, "2.0.0": { ...fail, message: "SyntaxError: worded differently" }, "4.0.0": pass }).results);
  assert.deepEqual([again.status, again.agree, again.added], ["confirmed", 3, [{ version: "4.0.0", state: "pass" }]]);
});

test("a rerun that changes sides differs from the card", () => {
  const again = compareWithCard(sweep({ "1.0.5": pass, "2.0.0": fail, "3.0.0": pass }), sweep({ "1.0.5": pass, "2.0.0": pass, "3.0.0": pass }).results);
  assert.equal(again.status, "differs");
  assert.deepEqual(again.differ, [{ version: "2.0.0", before: "fail", now: "pass" }]);
});

test("a rerun that names another release does not confirm the card, even when no release changed sides", () => {
  const slow = { kind: "not-loaded", message: "It did not load within 15 seconds." };
  const wrong = { kind: "value", value: false };
  // 2.0.0 did not load for the maker of the card. Here it does, and it is the one that broke it.
  const honest = compareWithCard(sweep({ "1.0.0": pass, "2.0.0": slow, "3.0.0": wrong }), sweep({ "1.0.0": pass, "2.0.0": wrong, "3.0.0": wrong }).results);
  assert.deepEqual([honest.status, honest.differ, honest.now.firstBad], ["differs", [], "2.0.0"]);
  // This card leaves 2.0.0 out.
  const sly = compareWithCard(sweep({ "1.0.0": pass, "3.0.0": wrong }), sweep({ "1.0.0": pass, "2.0.0": wrong, "3.0.0": wrong }).results);
  assert.deepEqual([sly.status, sly.added], ["differs", [{ version: "2.0.0", state: "fail" }]]);
  // What came out later is news, and no reason to doubt the card.
  const later = compareWithCard(sweep({ "1.0.0": pass, "2.0.0": wrong }), sweep({ "1.0.0": pass, "2.0.0": wrong, "3.0.0": pass }).results);
  assert.deepEqual([later.status, later.added], ["confirmed", [{ version: "3.0.0", state: "pass" }]]);
});

test("a rerun without a verdict of its own proves nothing", () => {
  const wrong = { kind: "value", value: false };
  const gone = { kind: "not-loaded", message: "gone" };
  const before = sweep({ "1.0.0": pass, "2.0.0": pass, "3.0.0": wrong });
  const flaky = [settle("1.0.0", [pass, wrong], true), ...before.results.slice(1)];
  assert.equal(compareWithCard(before, flaky).status, "inconclusive");
  const everywhere = sweep({ "1.0.0": wrong, "2.0.0": wrong, "3.0.0": wrong });
  assert.equal(compareWithCard(everywhere, sweep({ "1.0.0": gone, "2.0.0": gone, "3.0.0": wrong }).results).status, "inconclusive");
  assert.equal(compareWithCard(everywhere, everywhere.results).status, "confirmed");
  const nothing = sweep({ "1.0.0": gone, "2.0.0": gone });
  assert.equal(compareWithCard(nothing, nothing.results).status, "inconclusive");
});

test("a run that only one of the two computers stopped is no difference", () => {
  const stopped = { kind: "timeout", ms: 2000 };
  const before = sweep({ "1.0.0": pass, "1.0.1": pass, "2.0.0": stopped, "3.0.0": stopped });
  assert.equal(compareWithCard(before, before.results).status, "confirmed");
  const faster = compareWithCard(before, sweep({ "1.0.0": pass, "1.0.1": pass, "2.0.0": pass, "3.0.0": stopped }).results);
  assert.deepEqual([faster.status, faster.differ, faster.unsure], ["inconclusive", [], [{ version: "2.0.0", before: "fail", now: "pass" }]]);
  const slower = compareWithCard(before, sweep({ "1.0.0": stopped, "1.0.1": pass, "2.0.0": stopped, "3.0.0": stopped }).results);
  assert.deepEqual([slower.status, slower.unsure.length], ["confirmed", 1]);
});

test("a rerun that could not load a release the verdict rests on proves nothing", () => {
  const before = sweep({ "1.0.0": pass, "1.0.5": pass, "2.0.0": fail, "3.0.0": pass });
  const gone = { kind: "not-loaded", message: "gone" };
  assert.equal(compareWithCard(before, sweep({ "1.0.0": pass, "1.0.5": pass, "2.0.0": gone, "3.0.0": pass }).results).status, "inconclusive");
  assert.equal(compareWithCard(before, sweep({ "1.0.0": gone, "1.0.5": pass, "2.0.0": fail, "3.0.0": pass }).results).status, "confirmed");
  assert.equal(compareWithCard(before, sweep({ "1.0.0": pass, "1.0.5": pass, "3.0.0": pass }).results).status, "inconclusive");
});
