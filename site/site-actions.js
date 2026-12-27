// The site's operations as tools for its own agents. agent-manifest.json loads this file
// and lists the names. The rules live in app/lab.js and app/bench.js, which the page's own
// buttons use too.

import { inRanges, reportSweep } from "./app/bench.js";
import { lab } from "./app/lab.js";
import { answering, BUG, sharedReads, SWEEP } from "./app/shared-actions.js";

/** How long an agent waits for a sweep. A message has 90 seconds in all. */
const PATIENCE = 45000;

const PARTNERS = [{
  name: "Already Decided",
  about: "Says whether the maintainers of a public GitHub repository already decided on an idea, with links.",
  link: "https://muratbhh222-hub.github.io/already-decided/",
}];

const TITLE = { ...BUG.title, minLength: 1 };

const inputs = (properties, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, required, properties });

/** Refuse when the agent and the page are not talking about the same package. */
export function samePackage(name) {
  const swept = lab.sweep?.bug.package;
  if (!swept) throw new Error("Nothing was swept yet. Sweep the releases first.");
  if (name.trim() !== swept) throw new Error(`The last sweep on the page is about ${swept}, not ${name.trim().slice(0, 60)}. Sweep that package first.`);
}

const getLab = {
  name: "get_lab",
  description: "See what is on the page now: the bug in the editor (package, test, expect, title), the last sweep with its verdict, and links to partner sites. Call it when the visitor speaks of the page, the example or the last result, since they can change all of it by hand.",
  effect: "read",
  inputSchema: inputs({}),
  execute: () => ({ ok: true, ...lab.describe(), partners: PARTNERS }),
};

const sweepReleases = {
  ...SWEEP,
  description: `${SWEEP.description} It also puts the test in the page's editor, and the visitor watches each release turn green or red.`,
  // It only changes what the page shows, and the visitor can change that back.
  effect: "write",
  execute: answering(async (bug) => {
    const sweeping = lab.run(bug);
    let timer;
    const patience = new Promise((resolve) => { timer = setTimeout(resolve, PATIENCE); });
    const sweep = await Promise.race([sweeping, patience]).finally(() => clearTimeout(timer));
    if (sweep) return { ...reportSweep(sweep), cardReady: Boolean(sweep.card) };
    // Still running. It goes on in front of the visitor, and a failure shows there.
    sweeping.catch(() => {});
    const { done, versions } = lab.sweep;
    return { stillRunning: true, soFar: inRanges(versions.filter((version) => done.has(version)).map((version) => done.get(version))).slice(0, 40), note: `${done.size} of ${versions.length} releases are done. The page shows the rest as they finish. Read the verdict later with get_lab.` };
  }),
};

const saveCard = {
  name: "save_card",
  description: "Give the repro card of the last sweep a title, and get its link. The card holds the test, the right answer and every result, and anyone who opens it can run it again. Call it when the visitor wants to share or keep the result.",
  effect: "write",
  inputSchema: inputs({ package: BUG.package, title: TITLE }),
  execute: answering(async ({ package: name, title }) => {
    samePackage(name);
    const { card, link } = await lab.saveCard({ title });
    return { title: card.title, link, ...(link ? {} : { note: "The card is too long for a link. The visitor can download it on the page." }) };
  }),
};

const openIssue = {
  name: "open_issue",
  description: "Open GitHub's new issue form in a new tab, filled in from the last sweep by plain code. Call it only when the visitor asks for an issue. The browser shows them the whole text and asks first, and nothing is filed until they press the button on GitHub.",
  effect: "irreversible",
  inputSchema: inputs({ package: BUG.package, title: { ...TITLE, description: "The issue's title, in one line." } }),
  // Whatever goes wrong here goes wrong before a tab opens, so a failure is a plain "no".
  execute: answering(async ({ package: name, title }) => {
    samePackage(name);
    const { repository } = lab.openIssue({ title });
    return { repository, note: "The form is open in a new tab. It is not filed yet: the visitor files it on GitHub." };
  }),
};

export function registerActions(actions) {
  for (const action of [getLab, ...sharedReads(lab.bench), sweepReleases, saveCard, openIssue]) actions.register(action);
}
