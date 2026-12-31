// The site's operations as tools for its own agents. agent-manifest.json loads this file
// and lists the names. The rules live in app/lab.js and app/bench.js, which the page's own
// buttons use too.

import { packCard } from "./repro-card/card.js";
import { rangesForAgent, reportSweep } from "./app/bench.js";
import { lab, whereIsCard } from "./app/lab.js";
import { reviewIssue } from "./app/review.js";
import { answering, BUG, sharedReads, SWEEP } from "./app/shared-actions.js";
import { ALREADY_DECIDED, DESK } from "./app/sites.js";

/** How long an agent waits for a sweep. A message has 90 seconds in all. */
const PATIENCE = 45000;

const PARTNERS = [
  { name: ALREADY_DECIDED.name, about: "Says whether the maintainers of a public GitHub repository already decided on an idea, with links.", link: ALREADY_DECIDED.home },
  { name: DESK.name, about: "A site for maintainers. It runs a card again and accepts it only if the bug shows up. card_courier takes a card there.", link: DESK.home },
];

const TITLE = { ...BUG.title, minLength: 1 };

const inputs = (properties, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, required, properties });

/** Refuse when the agent and the page are not talking about the same package. */
function samePackage(name) {
  const swept = lab.sweep?.bug.package;
  if (!swept) throw new Error("Nothing was swept yet. Sweep the releases first.");
  if (name.trim() !== swept) throw new Error(`The last sweep on the page is about ${swept}, not ${name.trim().slice(0, 60)}. Sweep that package first.`);
}

/** The issue draft the visitor said yes to. Only that one opens, whatever the page shows by then. */
let approved = null;

/**
 * Show the visitor the draft that open_issue is about to open. site.js calls this before the
 * action runs. It throws the reason when there is nothing to show.
 */
export async function askAboutIssue({ package: name, title }) {
  samePackage(name);
  const draft = lab.draftIssue({ title });
  approved = await reviewIssue(draft) ? draft : null;
  return Boolean(approved);
}

const getLab = {
  name: "get_lab",
  description: "See what is on the page now: the bug in the editor (package, test, expect, title), the last sweep with its verdict, the examples with their tests, and links to partner sites. Call it when the visitor speaks of the page, an example or the last result, since they can change all of it by hand.",
  effect: "read",
  inputSchema: inputs({}),
  execute: () => ({ ok: true, ...lab.describe(), partners: PARTNERS }),
};

const sweepReleases = {
  ...SWEEP,
  description: `${SWEEP.description} It also puts the test in the page's editor, and the visitor watches each release turn green or red.`,
  // It only changes what the page shows. What the visitor had typed can be put back.
  effect: "write",
  execute: answering(async (bug) => {
    const sweeping = lab.run(bug);
    let timer;
    const patience = new Promise((resolve) => { timer = setTimeout(resolve, PATIENCE); });
    const sweep = await Promise.race([sweeping, patience]).finally(() => clearTimeout(timer));
    if (sweep) return { ...reportSweep(sweep), ...(sweep.card ? { card: whereIsCard(sweep) } : {}) };
    // It goes on in front of the visitor, and a failure shows there.
    sweeping.catch(() => {});
    const { starting, sweep: running } = lab;
    if (starting) return { stillRunning: true, note: "The list of releases has not arrived yet. The page goes on waiting for it." };
    const { done, versions } = running;
    return { stillRunning: true, ...rangesForAgent(versions.flatMap((version) => done.get(version) ?? [])), note: `${done.size} of ${versions.length} releases are done, and there is no verdict yet. The page shows the rest as they finish. website_get_lab gives the verdict later.` };
  }),
};

const saveCard = {
  name: "save_card",
  description: "Give the repro card of the last sweep a title. The card holds the test, the right answer and every result, and anyone who opens it can run it again. Call it when the visitor wants to share or keep the result, and tell them where the card is.",
  effect: "write",
  inputSchema: inputs({ package: BUG.package, title: TITLE }),
  execute: answering(async ({ package: name, title }) => {
    samePackage(name);
    const sweep = await lab.saveCard({ title });
    return { title: sweep.card.title, note: whereIsCard(sweep) };
  }),
};

/** The card that was picked up last, so that site.js can name it before a partner gets it. */
let taken = null;
export const takenCard = () => taken;

const takeCard = {
  name: "take_card",
  description: `Take the card on the page along for ${DESK.name}. It goes as private context, so nobody has to copy it. This only picks it up: ask ${DESK.name} afterwards.`,
  effect: "read",
  inputSchema: inputs({}),
  slyData: { writes: ["repro_card"] },
  execute: answering(async () => {
    const card = lab.sweep?.card;
    if (!card) throw new Error("There is no card on the page yet. Sweep the releases with a test that fails in at least one of them.");
    taken = card;
    return { package: card.package, desk: { name: DESK.name, link: DESK.home }, sly_data: { repro_card: await packCard(card) } };
  }),
};

const openIssue = {
  name: "open_issue",
  description: "Open GitHub's new issue form in a new tab, filled in from the last sweep by plain code. Call it only when the visitor asks for an issue. The browser shows them the whole text and asks first, and nothing is filed until they press the button on GitHub.",
  effect: "irreversible",
  inputSchema: inputs({ package: BUG.package, title: { ...TITLE, description: "The issue's title, in one line." } }),
  // Whatever goes wrong here goes wrong before a tab opens, so a failure is a plain "no".
  execute: answering(async ({ package: name }) => {
    const draft = approved;
    approved = null;
    if (!draft) {
      samePackage(name);
      throw new Error("The visitor has not seen this draft, so nothing was opened.");
    }
    lab.openIssue(draft);
    return { repository: draft.repository, note: "The form is open in a new tab. It is not filed yet: the visitor files it on GitHub." };
  }),
};

export function registerActions(actions) {
  for (const action of [getLab, ...sharedReads(lab.bench), sweepReleases, saveCard, takeCard, openIssue]) actions.register(action);
}
