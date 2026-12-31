// Starts the bug desk in the page. The rest of the page works without it.

import { startChat } from "./app/chat.js";
import { DESK } from "./app/sites.js";
import { askAboutIssue, takenCard } from "./site-actions.js";

const OWN_QUESTIONS = new Set(["open_issue"]);

/**
 * Ask the visitor before an action that cannot be undone. Opening an issue draft gets this
 * page's own dialog, which shows the whole text. Anything else, such as an action of a
 * partner site with the same name, gets the runtime's dialog, which names the site.
 */
async function review(items, askTheirWay) {
  const own = items.filter((item) => item.origin === location.origin && OWN_QUESTIONS.has(item.action));
  if (own.length && items.length > 1) throw new Error("Nothing ran. An issue draft needs its own question, so ask for it on its own.");
  // It throws when there is nothing to open, so no dialog comes up and the agent gets the reason.
  return own.length ? askAboutIssue(own[0].arguments) : askTheirWay(items);
}

/** The card is private context, which the runtime's question does not mention. */
const goesAlong = (host) => (host === new URL(DESK.home).host && takenCard()
  ? `The card "${takenCard().title}" goes along, with the package, the test, the right answer and what every release said.` : "");

await startChat({
  site: new URL("./", import.meta.url).href,
  name: "bug desk",
  greeting: "Tell me which npm package misbehaves, what you did, what came out and what should have. I write a test, run it on every release and tell you which one broke it.",
  otherwise: "The examples and the test editor still work.",
  review,
  goesAlong,
});
