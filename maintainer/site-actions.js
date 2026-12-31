// The desk's operations as tools for its own agents. agent-manifest.json loads this file and
// lists the names. The rules live in app/desk.js and app/decide.js, which the page's own
// buttons use too.

import { openCard } from "../site/app/bench.js";
import { answering } from "../site/app/shared-actions.js";
import { REPORTER } from "../site/app/sites.js";
import { cardFor, READ_TEST, reportCheck, reportTest, reportUnreadable, REVIEW } from "./app/desk-actions.js";
import { desk } from "./app/desk.js";

/** How long an agent waits for a check. A message has 90 seconds in all. */
const PATIENCE = 45000;

const getDesk = {
  name: "get_desk",
  description: "See what is on the page now: which cards this desk takes, the card on the desk, the last decision, the sample cards, and links to partner sites. Call it when the visitor speaks of the page, the card or the decision, since they can change all of it by hand.",
  effect: "read",
  inputSchema: { type: "object", additionalProperties: false, required: [], properties: {} },
  execute: () => ({
    ok: true,
    ...desk.describe(),
    partners: [{ name: REPORTER.name, about: "Makes repro cards. It finds the npm release that broke something and reads the maintainers' release notes.", link: REPORTER.home }],
  }),
};

const reviewCard = {
  ...REVIEW,
  description: `${REVIEW.description} A card you name is put on the desk, and the visitor watches the check.`,
  // It only changes what the page shows.
  effect: "write",
  execute: answering(async (args) => {
    if (args.sample || args.card) {
      const input = cardFor(args);
      let isThere;
      try {
        isThere = await desk.put(input, { sample: args.sample });
      } catch (error) {
        return reportUnreadable(error);
      }
      if (!isThere) throw new Error("Another card came onto the desk in the meantime, so this one was not checked.");
    }
    const { read } = desk;
    const checking = desk.run();
    let timer;
    const patience = new Promise((resolve) => { timer = setTimeout(resolve, PATIENCE); });
    const check = await Promise.race([checking, patience]).finally(() => clearTimeout(timer));
    if (check) return reportCheck(read, check);
    // It goes on in front of the visitor, and a failure shows there.
    checking.catch(() => {});
    return { stillRunning: true, note: "There is no decision yet. The page shows it when the check is done, and website_get_desk gives it later." };
  }),
};

const readTest = {
  ...READ_TEST,
  effect: "read",
  execute: answering(async (args) => reportTest(await openCard(cardFor(args, () => {
    if (!desk.read) throw new Error("There is no card on the desk yet.");
    return desk.read.packed;
  })))),
};

export function registerActions(actions) {
  for (const action of [getDesk, reviewCard, readTest]) actions.register(action);
}
