// Asks the visitor before anything leaves this page, and shows them first what would. The
// page's own buttons and the agents' actions both end up here.

import { formatValue } from "../repro-card/values.js";
import { el } from "./dom.js";
import { DESK } from "./sites.js";

/** Put a question over the page. Gives true when the visitor says yes. */
function ask({ question, yes, no }, ...parts) {
  return new Promise((resolve) => {
    const dialog = el("dialog", { class: "review", "aria-labelledby": "review-title" },
      // The heading takes the focus, so a stray Enter key confirms nothing.
      el("h2", { id: "review-title", tabIndex: -1, autofocus: true }, question),
      ...parts,
      el("div", { class: "buttons" },
        el("button", { type: "button", class: "primary", onclick: () => dialog.close("yes") }, yes),
        el("button", { type: "button", onclick: () => dialog.close("") }, no)));
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "yes");
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

const facts = (pairs) => el("dl", {}, Object.entries(pairs).flatMap(([name, value]) => [el("dt", {}, name), el("dd", {}, value)]));

/** Show an issue draft. Gives true when the visitor chooses to open it on GitHub. */
export const reviewIssue = (draft) => ask(
  { question: "Open this issue draft on GitHub?", yes: "Open the draft", no: "Do not open it" },
  el("p", {}, "A new tab opens GitHub's own form with this text in it. Nothing is filed until you press the button there."),
  draft.advice ? el("p", { class: "advice" }, draft.advice) : null,
  facts({ Repository: draft.repository, Title: draft.title, Text: el("pre", { tabIndex: 0 }, draft.body) }),
);

/** Show what the maintainer's site would get. Gives true when the visitor wants the card checked there. */
export const reviewHandoff = (card) => ask(
  { question: `Have ${DESK.name} check this card?`, yes: "Check it there", no: "Do not hand it over" },
  el("p", {}, `${DESK.name} is a site for maintainers, at ${new URL(DESK.home).host}. It runs the card again with its own copy of the code and accepts it only if the bug shows up. Its page opens in a hidden frame here, so the card stays in your browser.`),
  facts({
    Title: card.title,
    Package: card.package,
    Test: el("pre", { tabIndex: 0 }, card.test),
    "Right answer": formatValue(card.expect),
    Answers: `What ${Object.keys(card.answers).length === 1 ? "1 release" : `${Object.keys(card.answers).length} releases`} said`,
  }),
);
