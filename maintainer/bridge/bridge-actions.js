// What agents on other sites can ask of this desk. Their page loads this file in a hidden
// frame on this site's origin, so this site's own code checks the card, in their visitor's
// browser and in the same sandbox as here. The page around it cannot change the decision.
//
// Checking a card changes nothing, and what comes out is public, so every site may ask.

import { Bench, openCard } from "../../site/app/bench.js";
import { answering } from "../../site/app/shared-actions.js";
import { DESK } from "../../site/app/sites.js";
import { checkCard } from "../app/check-card.js";
import { cardFor, READ_TEST, reportCheck, reportTest, reportUnreadable, REVIEW } from "../app/desk-actions.js";

const FOR_EVERY_SITE = { effect: "read", availability: "bridge", callerOrigins: ["*"] };

/** How long a check may take. The message that asks for it has 90 seconds in all. */
const PATIENCE = 80000;

/**
 * The card a site hands over travels as private context under repro_card, packed as in a
 * card's link. So no model has to copy it, and none can change it on the way.
 */
const cardIn = (args, { slyData }) => cardFor(args, () => {
  if (typeof slyData?.repro_card === "string") return slyData.repro_card;
  throw new Error("No card came with this request. Send its link or its JSON as card, or hand it over as repro_card in the private context.");
});

/** Add the decision in this site's own words, for the visitor to see next to what any agent makes of it. */
const withNote = (report) => ({
  ...report,
  sly_data: { desk_decision: `${DESK.name} ${report.accepted ? "accepts" : "refuses"} this card. ${report.headline} ${report.detail}` },
});

export function registerActions(actions) {
  const bench = new Bench();

  actions.register({
    ...REVIEW,
    ...FOR_EVERY_SITE,
    timeoutMs: PATIENCE,
    slyData: { reads: ["repro_card"], writes: ["desk_decision"] },
    execute: answering(async (args, _, context) => {
      const input = cardIn(args, context);
      let read;
      try {
        read = await openCard(input);
      } catch (error) {
        return withNote(reportUnreadable(error));
      }
      const signal = AbortSignal.timeout(PATIENCE);
      try {
        return withNote(reportCheck(read, await checkCard(bench, read, { signal })));
      } catch (error) {
        throw signal.aborted ? new Error(`The check took longer than ${PATIENCE / 1000} seconds, so I stopped it. Open the card on ${new URL("../", import.meta.url)}, where it can take its time.`) : error;
      }
    }),
  });

  actions.register({
    ...READ_TEST,
    ...FOR_EVERY_SITE,
    slyData: { reads: ["repro_card"] },
    execute: answering(async (args, _, context) => reportTest(await openCard(cardIn(args, context)))),
  });
}
