// Runs a card again and decides on it. The page and the agents of other sites both come
// through here, so there is one set of rules for everyone.

import { writeCard } from "../../site/repro-card/card.js";
import { NotOnNpm } from "../../site/repro-card/releases.js";
import { decide, decideBefore, refuseMissing } from "./decide.js";

/** The two reasons that come from releases that did not run. */
const NOTHING_TO_GO_BY = new Set(["cannot-run", "cannot-compare"]);

/**
 * Check a card that openCard() has read. options are those of Bench.replay().
 *
 * Gives {decision, replay}. replay is what the rerun gave, or null when the card could be
 * decided on without one. It throws when nothing could be decided, such as without a
 * connection.
 */
export async function checkCard(bench, read, options = {}) {
  const early = decideBefore(read);
  if (early) return { decision: early, replay: null };
  try {
    const replay = await bench.replay(writeCard(read.card), options);
    const decision = decide(replay);
    // A release that never got here says nothing about the card.
    if (NOTHING_TO_GO_BY.has(decision.reason) && replay.after.results.some(({ outcome }) => outcome?.offline)) {
      throw new Error("jsDelivr could not be reached for every release, so nothing was decided. Check your connection and try again.");
    }
    return { decision, replay };
  } catch (error) {
    if (error instanceof NotOnNpm) return { decision: refuseMissing(error.message), replay: null };
    throw error;
  }
}
