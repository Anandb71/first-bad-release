// Starts the bug desk in the page. The rest of the page works without it.

import { lab } from "./app/lab.js";
import { reviewIssue } from "./app/review.js";
import { samePackage } from "./site-actions.js";

const GREETING = "Tell me which npm package misbehaves, what you did, what came out and what should have. I write a test, run it on every release and tell you which one broke it.";
const OWN_QUESTIONS = new Set(["open_issue"]);

/** The same test the runtime uses for its "API key required" badge. */
const needsKey = (engine) => !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");

/**
 * Ask the visitor before an action that cannot be undone. Opening an issue draft gets this
 * page's own dialog, which shows the whole text. Anything else, such as an action of a
 * partner site with the same name, gets the runtime's dialog, which names the site.
 */
async function review(items, askTheirWay) {
  const own = items.filter((item) => item.origin === location.origin && OWN_QUESTIONS.has(item.action));
  if (own.length && items.length > 1) throw new Error("Nothing ran. An issue draft needs its own question, so ask for it on its own.");
  let confirmed;
  if (own.length) {
    // A refusal is thrown here, so no dialog opens for something that cannot work, and the
    // agent gets the reason.
    const { package: name, title } = own[0].arguments;
    samePackage(name);
    confirmed = await reviewIssue(lab.draftIssue({ title }));
  } else {
    confirmed = await askTheirWay(items);
  }
  keepFocusInChat();
  return confirmed;
}

/** Show the runtime's question about contacting a partner site, and move the focus to it. */
async function consent(info, askTheirWay) {
  const answer = askTheirWay(info);
  const card = [...document.querySelectorAll("#ns-msgs .ns-consent")].at(-1);
  const title = card?.querySelector(".ns-consent-title");
  if (title) {
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    // Someone typing elsewhere on the page keeps their place.
    const active = document.activeElement;
    if (!active || active === document.body || active.closest("#agent-app")) {
      title.tabIndex = -1;
      title.focus();
    }
  }
  const decision = await answer;
  keepFocusInChat();
  return decision;
}

/** A closed dialog or an answered card leaves the focus on the page. Put it back in the chat. */
function keepFocusInChat() {
  if (!document.activeElement || document.activeElement === document.body) document.querySelector("#ns-input")?.focus();
}

async function start() {
  const status = document.querySelector("#assistant-status");
  try {
    const here = new URL("./", import.meta.url).href;
    // Loaded here, so a runtime that cannot load is reported like any other failure.
    const { boot } = await import("./runtime/index.js");
    const { engine } = await boot("#agent-app", { originUrl: here, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", here).href });
    const [confirmTheirWay, consentTheirWay] = [engine.onActionConfirm, engine.onConsent];
    engine.onActionConfirm = (items) => review(items, confirmTheirWay);
    engine.onConsent = (info) => consent(info, consentTheirWay);
    if (needsKey(engine)) {
      status.textContent = "The bug desk needs a key first. Add yours under AI model settings.";
    } else {
      status.textContent = "The bug desk is ready.";
      // "New chat" keeps the first message, so the greeting stays for the whole visit.
      const first = document.querySelector("#ns-msgs .ns-msg.bot");
      if (first) first.textContent = GREETING;
    }
  } catch (error) {
    status.textContent = "The bug desk could not load. The examples and the test editor still work.";
    console.error("The bug desk could not start", error);
  }
}

await start();
