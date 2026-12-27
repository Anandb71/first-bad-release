import assert from "node:assert/strict";
import { test } from "node:test";
import { Bench } from "../../site/app/bench.js";
import { EXAMPLES } from "../../site/app/examples.js";
import { Lab, whereIsCard } from "../../site/app/lab.js";
import { patch, pretendNpm, PretendRunner, value } from "./support.mjs";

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

test("a bug from somewhere else comes whole, so nothing of the last one stays behind", async () => {
  pretendNpm();
  const { lab } = newLab();
  await lab.run({ ...BUG, from: "1.0.1" });
  await lab.run({ package: "thing", test: "return pkg.other();", expect: "true" });
  assert.deepEqual(lab.bug, { title: "", package: "thing", test: "return pkg.other();", expect: "true", from: "", to: "" });
  assert.equal(lab.sweep.card.title, "thing gives the wrong answer");
});

test("what the visitor types is there for the agent, and comes back after the agent replaced it", async () => {
  pretendNpm();
  const { lab } = newLab();
  const mine = { title: "Mine", package: "mine", test: "return pkg.parse('x');", expect: "[1]", from: "", to: "" };
  lab.type(mine);
  assert.equal(lab.describe().test, mine.test);
  assert.equal(lab.replaced, null);
  await lab.run(BUG);
  assert.deepEqual([lab.bug.package, lab.replaced], ["thing", mine]);
  lab.putBack();
  assert.deepEqual([lab.bug, lab.replaced], [mine, null]);
  // An example that takes the place of another example is no loss.
  const { lab: other } = newLab();
  other.edit(EXAMPLES[1]);
  other.type({ test: EXAMPLES[1].test });
  other.edit(EXAMPLES[0]);
  assert.equal(other.replaced, null);
});

test("the editor comes back as it was after the page loads again", () => {
  const mine = { title: "Mine", package: "camelcase", test: "return 1;", expect: "1", from: "", to: "" };
  const reload = (lab) => {
    const next = new Lab({ bench: {} });
    next.restore(JSON.parse(JSON.stringify(lab.snapshot())));
    return next;
  };
  const typed = new Lab({ bench: {} });
  typed.type(mine);
  const second = reload(typed);
  assert.deepEqual([second.bug, second.replaced], [mine, null]);
  second.edit(EXAMPLES[1]);
  assert.deepEqual(second.replaced, mine, "typed text still counts as typed");
  const third = reload(second);
  assert.deepEqual([third.bug.package, third.replaced], ["pretty-bytes", mine]);
  third.edit(EXAMPLES[0]);
  assert.deepEqual(third.replaced, mine, "an example that takes the place of another replaces nothing");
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

test("a sweep that cannot start says why, and leaves the page as it was", async () => {
  pretendNpm();
  const { lab, events } = newLab();
  await assert.rejects(lab.run({ ...BUG, package: "nothing" }), /no package called "nothing"/);
  assert.deepEqual([lab.sweep, lab.refusal, lab.bug.package], [null, 'npm has no package called "nothing".', EXAMPLES[0].package]);
  const good = await lab.run(BUG);
  assert.equal(lab.refusal, "");
  events.length = 0;
  for (const bad of [{ ...BUG, package: "nothing" }, { ...BUG, expect: "" }, { ...BUG, from: "latest" }, { ...BUG, from: "9.0.0" }]) {
    await assert.rejects(lab.run(bad));
    assert.deepEqual([lab.sweep, lab.bug.test, lab.running], [good, BUG.test, false]);
    assert.ok(lab.sweep.card && lab.describe().didNotStart);
  }
  assert.ok(!events.includes("bug"));
});

test("can be stopped before the releases are known", async () => {
  globalThis.fetch = () => new Promise(() => {});
  const { lab } = newLab();
  const sweep = lab.run(BUG);
  assert.equal(lab.running, true);
  lab.stop();
  await assert.rejects(sweep, /Stopped/);
  assert.deepEqual([lab.running, lab.sweep, lab.refusal], [false, null, "Stopped. Nothing was decided."]);
});

test("a test that cannot be read gets a verdict, although nothing ran", async () => {
  pretendNpm();
  const lab = new Lab({ bench: new Bench({ runner: new PretendRunner(() => value(true), "SyntaxError: Unexpected token") }) });
  const sweep = await lab.run(BUG);
  assert.deepEqual([sweep.verdict.status, lab.sweep, lab.bug.test], ["broken-test", sweep, BUG.test]);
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
  lab.type({ test: "return 'something else';" });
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

test("opens the draft that was read, whatever was swept since, and says so when the tab is blocked", async () => {
  pretendNpm();
  const opened = [];
  const { lab } = newLab(undefined, (url) => opened.push(url));
  await lab.run(BUG);
  const draft = lab.draftIssue({ title: "Broken" });
  await lab.run({ ...BUG, title: "Something else", test: "return pkg.other();" });
  lab.openIssue(draft);
  assert.deepEqual(opened, [draft.url]);
  assert.match(draft.url, /^https:\/\/github\.com\/maker\/thing\/issues\/new\?title=Broken&body=/);
  const { lab: blocked } = newLab(undefined, () => false);
  assert.throws(() => blocked.openIssue(draft), /blocked the new tab/);
});

test("still gives a verdict when the repository cannot be looked up", async () => {
  pretendNpm(undefined, { "https://cdn.jsdelivr.net/npm/thing@1.0.9/package.json": 500 });
  const { lab } = newLab();
  const sweep = await lab.run(BUG);
  assert.equal(sweep.verdict.firstBad, "1.0.4");
  assert.throws(() => lab.draftIssue(), /could not look up the GitHub repository of thing/);
  await until(() => !sweep.notes[0].loading);
  assert.equal(sweep.notes[0].found, false);
});

test("tells an agent where the card is, and not its link", async () => {
  pretendNpm();
  const { lab } = newLab();
  const { link } = await lab.run(BUG);
  const { card, examples } = lab.describe();
  assert.equal(card.title, "It says no");
  assert.match(card.note, /^The card is on the page, under the verdict\. Buttons there copy its link/);
  assert.ok(!JSON.stringify(lab.describe()).includes(link.split("#")[1]));
  assert.deepEqual(examples.map((example) => example.test), EXAMPLES.map((example) => example.test));
  assert.match(whereIsCard({ link: null }), /too long for a link/);
  assert.match(whereIsCard({ link: "http://127.0.0.1:8080/card.html#card=a" }), /opens only there/);
});
