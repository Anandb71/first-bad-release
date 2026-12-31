// Starts the page.

import { unpackCard } from "../repro-card/card.js";
import { writeExpected } from "../repro-card/values.js";
import { byId } from "./dom.js";
import { lab } from "./lab.js";
import { LabView } from "./lab-view.js";
import { reviewHandoff, reviewIssue } from "./review.js";

const KEPT = "first-bad-release:editor";

new LabView(lab, { review: reviewIssue, reviewHandoff });

/** The card in the address, packed, or "". */
const cardInAddress = () => /^#card=(.+)$/.exec(location.hash)?.[1] ?? "";

/** A card can be opened here too, to change its test. Nothing runs until the visitor says so. */
async function openCardInEditor() {
  const packed = cardInAddress();
  if (!packed) return;
  try {
    const { card } = await unpackCard(packed);
    lab.edit({ title: card.title, package: card.package, test: card.test, expect: writeExpected(card.expect) });
    byId("editor").scrollIntoView();
  } catch (error) {
    byId("form-message").textContent = error.message;
  }
}

/**
 * Bring back what the editor held when this tab loads the page again, as it does after a key
 * is saved in the chat. Gives true when the card in the address was in the editor already.
 */
function restoreEditor() {
  try {
    const { card, ...editor } = JSON.parse(sessionStorage.getItem(KEPT)) ?? {};
    if (!editor.bug) return false;
    lab.restore(editor);
    return card === cardInAddress();
  } catch {
    // Without storage there is nothing to bring back.
    return false;
  }
}

function keepEditor() {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify({ card: cardInAddress(), ...lab.snapshot() }));
  } catch { /* The page works without it. */ }
}

const cardIsIn = restoreEditor();
lab.addEventListener("bug", keepEditor);
addEventListener("hashchange", openCardInEditor);
if (!cardIsIn) await openCardInEditor();
