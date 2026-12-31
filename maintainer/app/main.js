// Starts the page.

import { byId } from "../../site/app/dom.js";
import { desk } from "./desk.js";
import { DeskView } from "./desk-view.js";

new DeskView(desk);

/** A card in the address lands on the desk. Nothing in it runs until the visitor says so. */
async function takeFromAddress() {
  if (!location.hash.startsWith("#card=")) return;
  try {
    await desk.put(location.hash);
  } catch (error) {
    byId("form-message").textContent = error.message;
  }
}

/** Keep the card in the address, so it is still there when the page loads again, as it does after a key is saved. */
function keepInAddress() {
  history.replaceState(null, "", `${location.pathname}${location.search}${desk.link ? new URL(desk.link).hash : ""}`);
}

desk.addEventListener("card", keepInAddress);
addEventListener("hashchange", takeFromAddress);
await takeFromAddress();
