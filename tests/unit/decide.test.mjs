import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCard } from "../../maintainer/app/check-card.js";
import { decide, decideBefore, refuseUnreadable } from "../../maintainer/app/decide.js";
import { takes, tellPolicy } from "../../maintainer/app/policy.js";
import { Bench, cardFrom } from "../../site/app/bench.js";
import { compareWithCard, readCard } from "../../site/repro-card/card.js";
import { judge, notRun, settle } from "../../site/repro-card/verdict.js";
import { patch, pretendNpm, PretendRunner, pretendWeb, value, versions } from "./support.mjs";

const BUG = { package: "thing", title: "It says no", test: "return pkg.default();", expect: "true" };
/** thing breaks in 1.0.4 and stays that way. */
const breaks = (version) => value(patch(version) < 4);
const needsNode = { kind: "needs", name: "Node's child_process module" };

/** A bench on which every release answers by a rule. */
const benchWith = (answer, testError) => {
  const runner = new PretendRunner(answer, testError);
  return { runner, bench: new Bench({ runner }) };
};

/** The card a reporter gets when thing behaves like this for them. */
const cardOf = async (answer = breaks, bug = BUG) => readCard((await cardFrom(await benchWith(answer).bench.sweep(bug))).card);

/** Check a card on a desk where thing behaves like this. */
const checked = async (read, answer = breaks, testError = "") => {
  const { runner, bench } = benchWith(answer, testError);
  return { ...await checkCard(bench, read), runner };
};

test("accepts a card when the same releases pass and fail here", async () => {
  pretendNpm();
  const { decision, replay } = await checked(await cardOf());
  assert.deepEqual(decision, {
    accepted: true,
    reason: "holds-up",
    headline: "The bug shows up here too.",
    detail: "1.0.4 broke it. It is still broken in 1.0.9. All 10 releases I could compare gave the same result as on the card.",
    next: "Look at what changed between 1.0.3 and 1.0.4. If it was on purpose, tell the reporter. 1.0.9, the newest release that ran, still does it.",
  });
  assert.equal(replay.after.results.length, 10);
});

test("an accepted bug that is gone by now comes with that news", async () => {
  pretendNpm(versions(6));
  const read = await cardOf();
  pretendNpm(versions(8));
  const { decision } = await checked(read, (version) => value(patch(version) < 4 || patch(version) > 6));
  assert.equal(decision.accepted, true);
  assert.equal(decision.detail, "1.0.4 broke it. 1.0.7 fixed it. All 6 releases I could compare gave the same result as on the card. 2 releases came out after the card was made and ran as well.");
  assert.equal(decision.next, "1.0.7 already fixed it, so the reporter can upgrade. There is only something to do if you still look after an older line.");
});

test("a bug that was there from the start and got fixed is accepted too", async () => {
  pretendNpm();
  const fixed = (version) => value(patch(version) > 6);
  const { decision } = await checked(await cardOf(fixed), fixed);
  assert.equal(decision.accepted, true);
  assert.match(decision.detail, /^1\.0\.7 fixed it\./);
  assert.match(decision.next, /^1\.0\.7 already fixed it/);
});

test("refuses a card whose bug does not show up here", async () => {
  pretendNpm();
  const { decision } = await checked(await cardOf(), () => value(true));
  assert.deepEqual(decision, {
    accepted: false,
    reason: "does-not-reproduce",
    headline: "The bug does not show up here.",
    detail: "1.0.4, 1.0.5, 1.0.6 and 3 more fail on the card and pass here. Every release from the time of the card that ran gives the right answer.",
    next: "Ask the reporter to run the test again and to send a new card.",
  });
});

test("says so when only a release from after the card has the bug", async () => {
  pretendNpm(versions(6));
  const read = await cardOf();
  pretendNpm(versions(8));
  const { decision } = await checked(read, (version) => value(patch(version) < 7));
  assert.equal(decision.reason, "does-not-reproduce");
  assert.match(decision.detail, /A release that came out after the card does fail this test, so a new card may be worth it\.$/);
});

test("refuses a card with changed answers, and shows what gave it away", async () => {
  pretendNpm();
  const honest = await cardOf();
  const { "1.0.4": good } = { "1.0.4": honest.card.answers["1.0.0"] };
  const forged = readCard({ ...honest.card, answers: { ...honest.card.answers, "1.0.4": good } });
  const { decision } = await checked(forged);
  assert.deepEqual([decision.accepted, decision.reason], [false, "answers-differ"]);
  assert.equal(decision.detail, "1.0.4 passes on the card and fails here. The card says: 1.0.5 broke it. It is still broken in 1.0.9. I see: 1.0.4 broke it. It is still broken in 1.0.9.");
  assert.match(decision.next, /Somebody may have changed the answers, or they come from a place where the package behaves differently\./);
});

test("a card that left the telling release out is right in all it says, so it is accepted and corrected", async () => {
  pretendNpm();
  const honest = await cardOf();
  const read = readCard({ ...honest.card, answers: { ...honest.card.answers, "1.0.4": null } });
  const { decision } = await checked(read);
  assert.equal(decision.accepted, true);
  assert.match(decision.detail, /^1\.0\.4 broke it\. It is still broken in 1\.0\.9\. The card says: 1\.0\.5 broke it\. It is still broken in 1\.0\.9\. It leaves out releases that say more, but none of its own answers is wrong\./);
});

test("refuses a card that shows no bug or no release that works, without running it", async () => {
  pretendNpm();
  const { card } = await cardOf();
  const only = (state) => readCard({ ...card, answers: { "1.0.1": state, "1.0.2": state } });
  const none = await checked(only({ value: true }));
  assert.deepEqual([none.decision.accepted, none.decision.reason, none.replay, none.runner.runs.length], [false, "shows-no-bug", null, 0]);
  const all = await checked(only({ value: false }));
  assert.deepEqual([all.decision.accepted, all.decision.reason, all.replay, all.runner.runs.length], [false, "never-passed", null, 0]);
  assert.match(all.decision.next, /It can still be a real bug\./);
});

test("a card that cannot run here is refused without a word against the report", async () => {
  pretendNpm();
  const { decision } = await checked(await cardOf(), () => needsNode);
  assert.deepEqual([decision.accepted, decision.reason, decision.headline], [false, "cannot-run", "This card cannot run here."]);
  assert.equal(decision.detail, "None of its releases gave an answer. Each of them needs Node's child_process module, which a browser worker does not have.");
  assert.match(decision.next, /says nothing against the report/);
  // No release has the export, although the card says that some did.
  const gone = await checked(await cardOf(), () => ({ kind: "missing", names: ["parse"] }));
  assert.equal(gone.decision.reason, "cannot-run");
  assert.match(gone.decision.next, /The card says that some releases answered\./);
});

test("refuses when what ran here cannot show the bug, and says what is missing", async () => {
  pretendNpm();
  const read = await cardOf();
  const { decision } = await checked(read, (version) => (patch(version) > 3 ? needsNode : value(true)));
  assert.deepEqual([decision.accepted, decision.reason, decision.headline], [false, "cannot-compare", "I cannot say whether the bug shows up."]);
  assert.equal(decision.detail, "1.0.4, 1.0.5, 1.0.6 and 3 more could not run here. Of the releases I could compare, none fails.");
  assert.match((await checked(read, (version) => (patch(version) < 4 ? needsNode : value(false)))).decision.detail, /^1\.0\.0, 1\.0\.1, 1\.0\.2 and 1\.0\.3 could not run here\. Of the releases I could compare, none passes\.$/);
  // Somebody made a release up.
  const invented = readCard({ ...read.card, answers: { "1.0.8": { value: true }, "9.9.9": { value: false } } });
  assert.equal((await checked(invented, () => value(true))).decision.detail, "9.9.9 is not among the releases I can run. Of the releases I could compare, none fails.");
});

test("a bug that shows up is accepted, also when some other release cannot be compared", async () => {
  pretendNpm();
  const read = await cardOf();
  const { decision } = await checked(read, (version) => (version === "1.0.9" ? needsNode : breaks(version)));
  assert.equal(decision.accepted, true);
  assert.equal(decision.detail, "1.0.4 broke it. It is still broken in 1.0.8. The card says: 1.0.4 broke it. It is still broken in 1.0.9. All 9 releases I could compare gave the same result as on the card. 1.0.9 could not run here.");
});

test("how long a test takes differs between computers, so a run that was stopped on one side only does not count", async () => {
  pretendNpm();
  const slow = { kind: "timeout", ms: 2000 };
  const read = await cardOf((version) => (patch(version) < 8 ? breaks(version) : slow));
  const { decision } = await checked(read, (version) => (patch(version) < 8 ? breaks(version) : value(true)));
  assert.equal(decision.accepted, true);
  assert.match(decision.detail, / All 8 releases I could compare gave the same result as on the card\. 1\.0\.8 and 1\.0\.9 took too long on one side and not on the other\.$/);
  // When the hang is the whole bug, it has to show up here as well.
  const hangs = await cardOf((version) => (patch(version) < 4 ? value(true) : slow));
  assert.equal((await checked(hangs, (version) => (patch(version) < 4 ? value(true) : slow))).decision.accepted, true);
  assert.equal((await checked(hangs, () => value(true))).decision.reason, "cannot-compare");
});

test("refuses a test that cannot be read, and one that changes its answer", async () => {
  pretendNpm();
  const broken = await checked(await cardOf(), breaks, "SyntaxError: Unexpected token '('");
  assert.deepEqual([broken.decision.reason, broken.decision.detail], ["broken-test", "SyntaxError: Unexpected token '('."]);
  const flaky = await checked(await cardOf(), (version, run) => (version === "1.0.4" ? value(run === 1) : breaks(version)));
  assert.equal(flaky.decision.reason, "flaky");
  assert.match(flaky.decision.detail, /^1\.0\.4 gave two different answers to the same test\./);
});

test("a package that is not on npm is a reason, and a broken connection is none", async () => {
  pretendNpm();
  const read = await cardOf();
  const other = await checked(readCard({ ...read.card, package: "nothing" }));
  assert.deepEqual([other.decision.reason, other.decision.detail, other.replay], ["not-on-npm", 'npm has no package called "nothing".', null]);
  for (const left of [["0.1.0", "0.1.1"], ["3.0.0", "3.0.1"]]) {
    pretendNpm(left);
    assert.equal((await checked(read)).decision.detail, "npm has none of the releases on this card any more.");
  }
  pretendWeb({ "https://data.jsdelivr.com/v1/packages/npm/thing": 500 });
  await assert.rejects(checked(read), /jsDelivr answered 500/, "nothing is decided");
  // The connection can also break after the list of releases has arrived.
  pretendNpm();
  const lost = { kind: "not-loaded", message: "jsDelivr could not be reached. Check your connection.", offline: true };
  await assert.rejects(checked(read, () => lost), /nothing was decided\. Check your connection/);
  await assert.rejects(checked(read, (version) => (patch(version) > 3 ? lost : value(true))), /nothing was decided/);
  assert.equal((await checked(read, (version) => (version === "1.0.9" ? lost : breaks(version)))).decision.accepted, true, "the others were enough");
});

test("a desk for some packages sends the other cards back unread", async () => {
  pretendNpm();
  const read = await cardOf();
  assert.equal(decideBefore(read, []), null);
  assert.equal(decideBefore(read, ["other", "thing"]), null);
  const { accepted, reason, headline, detail } = decideBefore(read, ["@scope/other"]);
  assert.deepEqual([accepted, reason, headline, detail], [false, "other-package", "This desk takes no cards about thing.", "This desk takes cards about @scope/other."]);
  assert.deepEqual([takes("thing"), takes("thing", ["things"]), tellPolicy([])], [true, false, "This desk takes cards about any npm package."]);
});

test("something that is no card is refused in the words of whoever read it", () => {
  const { accepted, reason, detail } = refuseUnreadable("This is not a repro card.");
  assert.deepEqual([accepted, reason, detail], [false, "unreadable", "This is not a repro card."]);
});

/** Every way to fill some places with some choices. */
const ways = (choices, places) => (places ? ways(choices, places - 1).flatMap((rest) => choices.map((choice) => [...rest, choice])) : [[]]);

test("accepts exactly when no answer differs, none changes, and a pass and a fail came out the same here", () => {
  const runs = { pass: [value(true), value(true)], fail: [value(false), value(false)], skip: [needsNode], flaky: [value(true), value(false)] };
  const sweep = (states, once) => {
    const results = states.map((state, index) => (state === "left out" ? notRun(`1.0.${index}`) : settle(`1.0.${index}`, once ? runs[state].slice(0, 1) : runs[state], true)));
    return { results, verdict: judge(results) };
  };
  const reasons = new Set();
  let accepted = 0;
  for (const card of ways(["pass", "fail", "left out"], 4)) {
    const before = sweep(card, true);
    for (const here of ways(["pass", "fail", "skip", "flaky"], 4)) {
      const after = sweep(here);
      const early = decideBefore({ card: { package: "thing" }, verdict: before.verdict });
      const decision = early ?? decide({ card: {}, before, after, comparison: compareWithCard(before, after.results) });
      const compared = card.flatMap((state, index) => (state === "left out" || here[index] === "skip" ? [] : [[state, here[index]]]));
      const holds = !here.includes("flaky") && compared.every(([there, now]) => there === now) && new Set(compared.map(([there]) => there)).size === 2;
      assert.equal(decision.accepted, holds, `card: ${card.join(", ")}. here: ${here.join(", ")}. It said: ${decision.reason}`);
      assert.ok(decision.headline && decision.detail, "every decision says why");
      reasons.add(decision.reason);
      accepted += Number(holds);
    }
  }
  assert.ok(accepted > 100, `${accepted} were accepted`);
  assert.deepEqual([...reasons].sort(), ["answers-differ", "cannot-compare", "cannot-run", "does-not-reproduce", "flaky", "holds-up", "never-passed", "shows-no-bug"]);
});
