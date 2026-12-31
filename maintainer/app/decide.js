// Decides whether this desk accepts a card. Plain code, and no model has a say in it.
//
// The rule: run the card again, and accept it only when the bug shows up here as well. That is
// when a release that passes and one that fails do so here too, and no release gives another
// answer than the card says. Everything else goes back with a reason.
//
// A decision is {accepted, reason, headline, detail, next}. reason is a short word for code and
// for agents. next says what a maintainer can do now, or "".

import { compareVersions } from "../../site/repro-card/releases.js";
import { tell } from "../../site/repro-card/verdict.js";
import { takes, tellPolicy } from "./policy.js";

const refused = (reason, headline, detail, next = "") => ({ accepted: false, reason, headline, detail, next });

const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Some versions by name, and how many more there are. */
const some = (versions, most = 4) => (versions.length > most ? `${versions.slice(0, most - 1).join(", ")} and ${versions.length - most + 1} more` : list(versions));

const releases = (count) => (count === 1 ? "1 release" : `${count} releases`);

const ended = (sentence) => (/[.!?…]$/.test(sentence) ? sentence : `${sentence}.`);

/** The two verdicts with a release that passes and one that fails. */
const SHOWS_A_CHANGE = new Set(["first-bad", "only-fixed"]);

const answered = (state) => state === "pass" || state === "fail";

/** Something that is no card at all. problem says what is wrong with it. */
export const refuseUnreadable = (problem) => refused("unreadable", "This is not a card I can read.", problem, "Ask for the card's link or its file.");

/** A card about something npm does not have. problem says what is missing. */
export const refuseMissing = (problem) => refused("not-on-npm", "npm does not have what this card is about.", problem, "Ask the reporter which package they mean.");

/**
 * What can be decided from the card alone. Gives a decision, or null when the card has to run.
 *
 * read is what openCard() gives: {card, results, verdict}.
 */
export function decideBefore({ card, verdict }, packages) {
  if (!takes(card.package, packages)) return refused("other-package", `This desk takes no cards about ${card.package}.`, tellPolicy(packages));
  if (SHOWS_A_CHANGE.has(verdict.status)) return null;
  const nothingRan = "The card's own answers show that, so nothing was run.";
  if (verdict.status === "every-release") {
    return refused("never-passed", "Nothing on this card shows that the test can pass.",
      `Every release on it fails. What the right answer is rests on the reporter's word alone. ${nothingRan}`,
      "It can still be a real bug. A person has to read the test and say so.");
  }
  return refused("shows-no-bug", "This card shows no bug.", `It says: ${tell(verdict).headline} ${nothingRan}`);
}

/**
 * Decide after the card was run again. replay is what Bench.replay() gives.
 *
 * Only the releases from the time of the card count. What came out later cannot make a card
 * wrong. It does matter for what to do next.
 */
export function decide(replay) {
  const { before, after, comparison: { differ, unsure, now } } = replay;
  if (after.verdict.status === "broken-test" && !after.results.length) {
    return refused("broken-test", "The test on this card cannot be read as JavaScript.", ended(after.verdict.why));
  }
  if (!now.newestRun) return refuseUnrun(now);
  if (now.counts.flaky) {
    const { version } = after.results.find((result) => result.state === "flaky");
    return refused("flaky", "The answer changes from run to run.", `${version} gave two different answers to the same test. A test that does not repeat proves nothing, for or against.`,
      "Ask for a test that gives the same answer every time.");
  }
  if (differ.length) return refuseFalse(replay);
  // Whatever is left ran on both sides and came out the same.
  const open = new Set(unsure.map(({ version }) => version));
  const shown = new Set(before.results.filter(({ version, state }) => answered(state) && !open.has(version)).map(({ state }) => state));
  if (shown.has("pass") && shown.has("fail")) return accept(replay);
  const missing = shown.size ? `Of the releases I could compare, none ${shown.has("pass") ? "fails" : "passes"}.` : "That leaves nothing to compare.";
  return refused("cannot-compare", "I cannot say whether the bug shows up.", `${tellOpen(unsure)} ${missing}`,
    "Try again later. If it stays like this, run the test by hand or ask for a new card.");
}

/** Say which releases could not be compared, and why not. */
function tellOpen(unsure) {
  const say = (which, one, many = one) => {
    const versions = unsure.filter(which).map(({ version }) => version);
    return versions.length ? `${some(versions)} ${versions.length === 1 ? one : many}.` : "";
  };
  return [
    say(({ now }) => now === "gone", "is not among the releases I can run", "are not among the releases I can run"),
    say(({ before, now }) => answered(before) && now === "skip", "could not run here"),
    say(({ before, now }) => !answered(before) && answered(now), "could not run where the card was made"),
    say(({ before, now }) => answered(before) && answered(now), "took too long on one side and not on the other"),
  ].filter(Boolean).join(" ");
}

/** No release from the time of the card gave an answer here, right or wrong. */
function refuseUnrun(now) {
  if (now.status === "broken-test") {
    const { headline, detail } = tell(now);
    return refused("cannot-run", headline, detail, "The card says that some releases answered. Ask the reporter to run the test again.");
  }
  const why = now.why ? ` ${now.example ? `${now.example}, for one,` : "Each of them"} ${ended(now.why)}` : "";
  return refused("cannot-run", "This card cannot run here.", `None of its releases gave an answer.${why}`,
    "That is a limit of this desk and says nothing against the report. It only runs packages that work in a browser worker, without a page and without Node.");
}

/** At least one release gives another answer here than the card says. */
function refuseFalse({ before, after, comparison: { differ, now } }) {
  const changed = (from, words) => {
    const versions = differ.filter((one) => one.before === from).map(({ version }) => version);
    return versions.length ? `${some(versions)} ${words[versions.length === 1 ? 0 : 1]} here. ` : "";
  };
  const what = changed("pass", ["passes on the card and fails", "pass on the card and fail"]) + changed("fail", ["fails on the card and passes", "fail on the card and pass"]);
  if (!now.counts.fail) {
    const later = after.verdict.counts.fail ? " A release that came out after the card does fail this test, so a new card may be worth it." : "";
    return refused("does-not-reproduce", "The bug does not show up here.", `${what}Every release from the time of the card that ran gives the right answer.${later}`,
      "Ask the reporter to run the test again and to send a new card.");
  }
  return refused("answers-differ", "The releases do not give the answers on this card.",
    `${what}The card says: ${tell(before.verdict).headline} I see: ${tell(now).headline}`,
    "Somebody may have changed the answers, or they come from a place where the package behaves differently. I cannot tell which. Ask for a new card.");
}

function accept({ before, after, comparison: { agree, unsure, now, status } }) {
  // With the releases that came out since, the bug may be gone by now. That is good to know.
  const today = SHOWS_A_CHANGE.has(after.verdict.status) ? after.verdict : now;
  const claim = tell(before.verdict).headline;
  const last = before.results.at(-1).version;
  const since = after.results.filter(({ version, state }) => state !== "not-run" && compareVersions(version, last) > 0).length;
  return {
    accepted: true,
    reason: "holds-up",
    headline: "The bug shows up here too.",
    detail: [
      tell(today).headline,
      tell(now).headline === claim ? "" : `The card says: ${claim}`,
      status === "differs" ? "It leaves out releases that say more, but none of its own answers is wrong." : "",
      `All ${agree} releases I could compare gave the same result as on the card.`,
      tellOpen(unsure),
      since ? `${releases(since)} came out after the card was made and ran as well.` : "",
    ].filter(Boolean).join(" "),
    next: nextStep(today),
  };
}

/** What a maintainer can do about a bug that is real. */
function nextStep({ breaks, stillBad, newestRun, fixedIn }) {
  const last = breaks.at(-1);
  if (stillBad) return `Look at what changed between ${last.lastGood} and ${last.firstBad}. If it was on purpose, tell the reporter. ${newestRun === last.firstBad ? "That is the newest release that ran." : `${newestRun}, the newest release that ran, still does it.`}`;
  return `${last?.fixedIn ?? fixedIn} already fixed it, so the reporter can upgrade. There is only something to do if you still look after an older line.`;
}
