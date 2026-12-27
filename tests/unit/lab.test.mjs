import assert from "node:assert/strict";
import { test } from "node:test";
import { Bench } from "../../site/app/bench.js";
import { EXAMPLES } from "../../site/app/examples.js";
import { Lab } from "../../site/app/lab.js";
import { patch, pretendNpm, PretendRunner, pretendWeb, value } from "./support.mjs";

const BUG = { package: "thing", title: "It says no", test: "return pkg.default();", expect: "true" };

function newLab(answer = (version) => value(patch(version) < 4), openTab = () => true) {
  const lab = new Lab({ bench: new Bench({ runner: new PretendRunner(answer) }), openTab });
  const events = [];
  for (const type of ["bug", "sweep", "result"]) lab.addEventListener(type, () => events.push(type));
  return { lab, events };
}

const until = async (what) => {
  for (let tries = 0; tries < 200; tries += 1) {
    if (what()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Never happened: ${what}`);
};

test("starts with an example in the editor and nothing decided", () => {
  const { lab } = newLab();
  assert.equal(lab.bug.package, EXAMPLES[0].package);
  assert.equal(lab.sweep, null);
  const { lastSweep, card, running } = lab.describe();
  assert.deepEqual([lastSweep, card, running], [null, null, false]);
});

test("a sweep fills the page: results, verdict, card, then the notes", async () => {
  pretendNpm(undefined, { "https://api.github.com/repos/maker/thing/releases/tags/v1.0.4": { body: "- Says no now", html_url: "https://github.com/maker/thing/releases/tag/v1.0.4", published_at: "2026-01-02T03:04:05Z" } });
  const { lab, events } = newLab();
  const sweep = await lab.run(BUG);
  assert.equal(sweep.verdict.firstBad, "1.0.4");
  assert.equal(events.filter((event) => event === "result").length, 10);
  assert.equal(lab.bug.title, "It says no");
  assert.match(sweep.link, /card\.html#card=/);
  await until(() => !sweep.notes[0].loading);
  assert.deepEqual([sweep.notes.length, sweep.notes[0].text, sweep.notes[0].date], [1, "• Says no now", "2026-01-02"]);
});

test("a new package clears what belonged to the old one", () => {
  const { lab } = newLab();
  lab.edit({ package: "thing", test: "return 1;" });
  assert.deepEqual(lab.bug, { from: "", to: "", title: "", package: "thing", test: "return 1;", expect: "" });
});

test("one sweep at a time", async () => {
  pretendNpm();
  const { lab } = newLab();
  const first = lab.run(BUG);
  await assert.rejects(lab.run(BUG), /already running/);
  assert.equal((await first).verdict.status, "first-bad");
});

test("a stopped sweep decides nothing", async () => {
  pretendNpm();
  const { lab } = newLab();
  lab.addEventListener("result", () => lab.stop());
  await assert.rejects(lab.run(BUG), /Stopped\. Nothing was decided\./);
  assert.deepEqual([lab.sweep.running, lab.sweep.verdict, lab.sweep.card], [false, null, null]);
  assert.throws(() => lab.draftIssue(), /no bug to report yet/);
});

test("a sweep that cannot start says why, and the next one works", async () => {
  pretendNpm();
  const { lab } = newLab();
  await assert.rejects(lab.run({ ...BUG, package: "nothing" }), /no package called "nothing"/);
  assert.equal(lab.sweep.error, 'npm has no package called "nothing".');
  assert.equal((await lab.run(BUG)).error, "");
});

test("a sweep without a bug makes no card and no issue", async () => {
  pretendNpm();
  const { lab } = newLab(() => value(true));
  const sweep = await lab.run(BUG);
  assert.deepEqual([sweep.verdict.status, sweep.card, sweep.notes], ["no-release", null, []]);
  await assert.rejects(lab.saveCard({ title: "x" }), /no bug to put on a card/);
});

test("the card and the issue keep to the test that ran, whatever the editor says now", async () => {
  pretendNpm();
  const { lab } = newLab();
  await lab.run(BUG);
  lab.edit({ test: "return 'something else';" });
  assert.equal(lab.sweep.card.test, BUG.test);
  assert.ok(lab.draftIssue().body.includes(BUG.test));
  assert.equal(lab.describe().lastSweep.sameAsEditor, false);
});

test("a new title goes on the card and into its link", async () => {
  pretendNpm();
  const { lab } = newLab();
  const { link } = await lab.run(BUG);
  const { card, link: better } = await lab.saveCard({ title: "  A better name " });
  assert.equal(card.title, "A better name");
  assert.notEqual(better, link);
  // The card has the date of its sweep, so nothing else in it changes.
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await lab.saveCard({ title: "A better name" })).link, better);
});

test("opens the draft on GitHub, and says so when the browser blocks the tab", async () => {
  pretendNpm();
  const opened = [];
  const { lab } = newLab(undefined, (url) => opened.push(url));
  await lab.run(BUG);
  assert.equal(lab.openIssue({ title: "Broken" }).repository, "maker/thing");
  assert.match(opened[0], /^https:\/\/github\.com\/maker\/thing\/issues\/new\?title=Broken&body=/);
  const { lab: blocked } = newLab(undefined, () => false);
  await blocked.run(BUG);
  assert.throws(() => blocked.openIssue(), /blocked the new tab/);
});

test("still gives a verdict when GitHub cannot be reached", async () => {
  const asked = pretendNpm(undefined, { "https://cdn.jsdelivr.net/npm/thing@1.0.9/package.json": 500 });
  const { lab } = newLab();
  const sweep = await lab.run(BUG);
  assert.equal(sweep.verdict.firstBad, "1.0.4");
  assert.throws(() => lab.draftIssue(), /names no GitHub repository/);
  await until(() => !sweep.notes[0].loading);
  assert.equal(sweep.notes[0].found, false);
  assert.ok(asked.length);
  pretendWeb({});
});
