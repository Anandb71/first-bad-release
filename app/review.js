// Asks the visitor before an issue draft is opened, and shows them all of it first. The
// page's own button and the agents' action both end up here.

import { el } from "./dom.js";

/** Show an issue draft. Gives true when the visitor chooses to open it on GitHub. */
export function reviewIssue(draft) {
  return new Promise((resolve) => {
    // The heading takes the focus, so a stray Enter key confirms nothing.
    const heading = el("h2", { id: "review-title", tabIndex: -1, autofocus: true }, "Open this issue draft on GitHub?");
    const dialog = el("dialog", { class: "review", "aria-labelledby": "review-title" },
      heading,
      el("p", {}, "A new tab opens GitHub's own form with this text in it. Nothing is filed until you press the button there."),
      draft.advice ? el("p", { class: "advice" }, draft.advice) : null,
      el("dl", {},
        el("dt", {}, "Repository"), el("dd", {}, draft.repository),
        el("dt", {}, "Title"), el("dd", {}, draft.title),
        el("dt", {}, "Text"), el("dd", {}, el("pre", { tabIndex: 0 }, draft.body))),
      el("div", { class: "buttons" },
        el("button", { type: "button", class: "primary", onclick: () => dialog.close("open") }, "Open the draft"),
        el("button", { type: "button", onclick: () => dialog.close("") }, "Do not open it")));
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "open");
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
