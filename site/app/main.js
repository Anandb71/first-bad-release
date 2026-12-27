// Starts the page.

import { unpackCard } from "../repro-card/card.js";
import { writeExpected } from "../repro-card/values.js";
import { byId } from "./dom.js";
import { lab } from "./lab.js";
import { LabView } from "./lab-view.js";
import { reviewIssue } from "./review.js";

new LabView(lab, { review: reviewIssue });

/** A card can be opened here too, to change its test. Nothing runs until the visitor says so. */
async function openCardInEditor() {
  const packed = /^#card=(.+)$/.exec(location.hash)?.[1];
  if (!packed) return;
  try {
    const { card } = await unpackCard(packed);
    lab.edit({ title: card.title, package: card.package, test: card.test, expect: writeExpected(card.expect), from: "", to: "" });
    byId("editor").scrollIntoView();
  } catch (error) {
    byId("form-message").textContent = error.message;
  }
}

addEventListener("hashchange", openCardInEditor);
await openCardInEditor();
