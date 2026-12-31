// Hands a card to Can Reproduce, the maintainer's site, without a chat and without a key.
//
// That site's own code checks the card, in a hidden frame from its own address. This page only
// gets the decision. It cannot reach into the frame, just as that site does not take this
// page's word for anything.

import { packCard } from "../repro-card/card.js";
import { cardAddress, DESK } from "./sites.js";

/** What one site hands to another may be 64 KB of JSON, with everything around it. */
const LONGEST = 60000;

/** Open the frame the way the chat's runtime does it for the agents. */
async function openFrame() {
  // Loaded only now, so the rest of the page does not need it.
  const { ActionBridgeClient } = await import("../runtime/action-transport.js");
  const frame = new ActionBridgeClient(new URL("bridge/action-bridge.html", DESK.home).href, DESK.name);
  return {
    connect: () => frame.connect(),
    reviewCard: (packed) => frame.request("execute", { name: "review_card", args: {}, requestId: crypto.randomUUID(), slyData: { repro_card: packed } }),
    close: () => frame.dispose(),
  };
}

/**
 * Have a card checked there. Gives {accepted, headline, detail, link}, or throws with the
 * reason in plain words. link opens the card on that site's page.
 */
export async function askDesk(card, { signal, open = openFrame } = {}) {
  const packed = await packCard(card);
  if (packed.length > LONGEST) throw new Error(`This card is too large to hand over. Download it and open the file on ${DESK.name}.`);
  const frame = await open();
  const stop = () => frame.close();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    signal?.throwIfAborted();
    await frame.connect().catch(() => {
      throw new Error(`${DESK.name} could not be reached. Your card is fine. Try again later, or send its link.`);
    });
    const { ok, reason, accepted, headline, detail } = await frame.reviewCard(packed);
    if (!ok) throw new Error(`${DESK.name} did not check the card. ${reason}`);
    return { accepted: accepted === true, headline: String(headline), detail: String(detail), link: cardAddress(DESK.home, packed) };
  } finally {
    signal?.removeEventListener("abort", stop);
    frame.close();
  }
}
