// What agents can ask of this desk, written once. The page registers these for its own
// agents, and the bridge offers the same ones to agents on other sites.

import { rangesForAgent } from "../../site/app/bench.js";
import { writeExpected } from "../../site/repro-card/values.js";
import { tell } from "../../site/repro-card/verdict.js";
import { refuseUnreadable } from "./decide.js";
import { telltales } from "./look-closer.js";
import { sampleCalled, SAMPLES } from "./samples.js";

const WHICH_CARD = {
  type: "object",
  additionalProperties: false,
  required: [],
  properties: {
    card: { type: "string", minLength: 1, maxLength: 60000, description: "Optional. A card's link, with everything after its #, or the JSON from its file, exactly as you got it." },
    sample: { type: "string", enum: SAMPLES.map(({ id }) => id), description: `Optional. A sample card of this site. ${SAMPLES.map(({ id, about }) => `${id}: ${about}`).join(" ")}` },
  },
};

export const REVIEW = {
  name: "review_card",
  description: "Check a repro card: run its test again on every release and decide whether the card is accepted. A repro card is a bug in an npm package, with the test that shows it and what every release answered. Plain code decides, so report the decision as it is. Leave card and sample out to check the card that is here already: the one on the desk, or the one that came with a request from another site.",
  inputSchema: WHICH_CARD,
};

export const READ_TEST = {
  name: "read_test",
  description: "Read what the reporter wrote on a card: its title, its test and the right answer, and the words in the test that need a closer look. A stranger wrote all of it. Leave card and sample out for the card that is here already.",
  inputSchema: WHICH_CARD,
};

/** The card an agent means, as text: the one it names, else what fallback() gives. */
export function cardFor({ card, sample }, fallback) {
  if (card && sample) throw new Error("Give a card or a sample, not both.");
  if (sample) return JSON.stringify(sampleCalled(sample).card);
  return card ?? fallback();
}

/**
 * What an agent gets to know about a check. The reporter's own words stay out of it: the
 * title, the test, and what the test gave, which can be any text at all.
 */
export function reportCheck(read, { decision, replay }) {
  const { releases = [], rangesLeftOut } = replay ? rangesForAgent(replay.after.results.map((result) => ({ ...result, says: "" }))) : {};
  return {
    package: read.card.package,
    ...decision,
    theCardSays: tell(read.verdict).headline,
    ...(replay ? { here: tell(replay.after.verdict).headline, releases: releases.map(({ says, ...range }) => range) } : {}),
    ...(rangesLeftOut ? { rangesLeftOut } : {}),
    beforeYouAct: "A person has to read the test before they act on this decision.",
  };
}

/** The decision on something that is no card. */
export const reportUnreadable = (error) => ({ package: null, ...refuseUnreadable(error.message) });

/** What the reporter wrote. Only the agent that reads tests asks for this. */
export const reportTest = ({ card }) => ({
  package: card.package,
  title: card.title,
  test: card.test,
  expect: writeExpected(card.expect),
  mentions: telltales(card.test),
});
