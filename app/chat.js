// Starts the chat on a page. Both sites use this file. The rest of a page works without it.

import { el } from "./dom.js";
import { keepKeyInTab, sayWhereTheKeyIs } from "./key-in-tab.js";

const KEY_IS_SHARED = "This browser lets every project on this address read your key. Use one with a low limit, and delete the setup when you are done.";

/** The same test the runtime uses for its "API key required" badge. */
const needsKey = (engine) => !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");

/**
 * Start the chat in #agent-app and say in #assistant-status how that went.
 *
 * site: the address of the folder this site is served from.
 * name: what the page calls its chat, such as "bug desk".
 * greeting: the first message, once the chat has a key.
 * otherwise: what still works when the chat cannot load.
 * review(items, askTheirWay): asks before an action that cannot be undone.
 * goesAlong(host): what a partner site gets besides the request, in a sentence, or "".
 */
export async function startChat({ site, name, greeting, otherwise, review = (items, askTheirWay) => askTheirWay(items), goesAlong = () => "" }) {
  const status = document.querySelector("#assistant-status");
  const app = document.querySelector("#agent-app");
  try {
    const keyStaysHere = keepKeyInTab();
    // Loaded here, so a runtime that cannot load is reported like any other failure.
    const { boot } = await import("../runtime/index.js");
    sayWhereTheKeyIs(app);
    const { engine } = await boot("#agent-app", { originUrl: site, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", site).href });
    const [confirmTheirWay, consentTheirWay] = [engine.onActionConfirm, engine.onConsent];
    engine.onActionConfirm = async (items) => {
      const confirmed = await review(items, confirmTheirWay);
      keepFocusInChat();
      return confirmed;
    };
    engine.onConsent = (info) => consent(info, consentTheirWay, goesAlong);
    const ready = needsKey(engine) ? `The ${name} needs a key first. Add yours under AI model settings.` : `The ${name} is ready.`;
    status.textContent = keyStaysHere ? ready : `${ready} ${KEY_IS_SHARED}`;
    if (!needsKey(engine)) {
      // "New chat" keeps the first message, so the greeting stays for the whole visit.
      const first = document.querySelector("#ns-msgs .ns-msg.bot");
      if (first) first.textContent = greeting;
    }
  } catch (error) {
    status.textContent = `The ${name} could not load. ${otherwise}`;
    console.error(`The ${name} could not start`, error);
  }
}

/** Show the runtime's question about contacting a partner site, and move the focus to it. */
async function consent(info, askTheirWay, goesAlong) {
  const answer = askTheirWay(info);
  const card = [...document.querySelectorAll("#ns-msgs .ns-consent")].at(-1);
  const title = card?.querySelector(".ns-consent-title");
  if (title) {
    // The runtime shows the request. It does not say what else the partner gets.
    const along = goesAlong(info.peerOrigin);
    if (along) card.querySelector(".ns-consent-actions")?.before(el("p", { class: "consent-along" }, along));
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
