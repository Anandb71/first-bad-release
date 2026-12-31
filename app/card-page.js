// Opens a repro card and runs it again. A card can come from anyone, so nothing in it runs
// until the visitor presses the button, and everything it says is shown as plain text.

import { cardFileName, cardLink, writeCard } from "../repro-card/card.js";
import { formatValue } from "../repro-card/values.js";
import { tell } from "../repro-card/verdict.js";
import { Bench, CARD_PAGE, openCard, tellReplay } from "./bench.js";
import { byId, copyFrom, download } from "./dom.js";
import { DESK } from "./sites.js";
import { ReleaseStrip } from "./strip.js";

const bench = new Bench();
const strip = new ReleaseStrip(byId("strip"), byId("strip-line"));
let stop = null;
let opened = null;

const HOW_IT_RUNS = "Your browser downloads every release from jsDelivr and runs the test twice on each. That usually takes a few seconds, and nothing gets installed.";

/** Counts the cards that were asked for, so a slow one cannot open over a later one. */
let asked = 0;

async function show(input) {
  asked += 1;
  const turn = asked;
  byId("opener-message").textContent = "";
  try {
    const read = await openCard(input);
    const link = await cardLink(read.card, CARD_PAGE);
    if (turn === asked) display(read, link);
  } catch (error) {
    if (turn === asked) showOpener(error.message);
  }
}

function display(read, link) {
  stop?.abort();
  opened = read;
  const { card, results, verdict } = read;
  document.title = `${card.title} · First Bad Release`;
  byId("card-made").textContent = card.made ? `Repro card, made on ${new Date(card.made).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` : "Repro card";
  byId("card-title").textContent = card.title;
  byId("card-test").textContent = card.test;
  byId("card-expect").textContent = formatValue(card.expect);
  byId("card-limit").textContent = card.limitMs === 1000 ? "1 second" : `${card.limitMs / 1000} seconds`;
  delete byId("result").dataset.replay;
  showWhatTheCardSays();
  sayRerun("Do not take the card's word for it", HOW_IT_RUNS);
  byId("rerun").textContent = "Run it in my browser";
  byId("copy-link").hidden = !link;
  byId("copy-link").onclick = (event) => copyFrom(event.currentTarget, link);
  byId("save-file").onclick = () => download(cardFileName(card), writeCard(card));
  byId("edit-card").hidden = !link;
  if (link) byId("edit-card").href = new URL(`./${new URL(link).hash}`, CARD_PAGE).href;
  // A card that is too long for a link has to go there as a file.
  byId("open-desk").href = new URL(link ? new URL(link).hash : "", DESK.home).href;
  byId("opener").hidden = true;
  byId("opened").hidden = false;
  byId("open-another").hidden = false;
  byId("card-title").focus({ preventScroll: true });
}

function showOpener(message = "") {
  asked += 1;
  stop?.abort();
  opened = null;
  document.title = "Repro card · First Bad Release";
  byId("opener").hidden = false;
  byId("opened").hidden = true;
  byId("open-another").hidden = true;
  byId("opener-message").textContent = message;
}

function showVerdict(results, verdict) {
  const { headline, detail } = tell(verdict);
  byId("verdict").textContent = headline;
  byId("verdict-detail").textContent = detail;
  strip.show(results.map((result) => result.version));
  strip.finish(results, verdict);
}

function showWhatTheCardSays() {
  const { card, results, verdict } = opened;
  byId("subject").textContent = `${card.package} · ${results.length} releases · as the card has it`;
  showVerdict(results, verdict);
}

function sayRerun(headline, detail) {
  byId("rerun-title").textContent = headline;
  byId("rerun-text").textContent = detail;
}

async function rerun() {
  const { card } = opened;
  stop = new AbortController();
  const { signal } = stop;
  const done = new Set();
  let total = 0;
  byId("rerun").disabled = true;
  byId("stop").hidden = false;
  byId("result").setAttribute("aria-busy", "true");
  delete byId("result").dataset.replay;
  sayRerun("Running it here", "Looking up the releases.");
  try {
    const replay = await bench.replay(writeCard(card), {
      signal,
      onStart: ({ versions }) => {
        if (signal.aborted) return;
        total = versions.length;
        strip.show(versions);
        byId("subject").textContent = `${card.package} · ${total} releases · running here`;
        byId("rerun-text").textContent = `0 of ${total} releases.`;
      },
      onResult: (result) => {
        if (signal.aborted) return;
        done.add(result.version);
        strip.mark(result);
        byId("rerun-text").textContent = `${done.size} of ${total} releases.`;
      },
    });
    signal.throwIfAborted();
    const { headline, detail } = tellReplay(replay);
    byId("result").dataset.replay = replay.comparison.status;
    byId("subject").textContent = `${card.package} · ${replay.after.results.length} releases · as run in this browser`;
    showVerdict(replay.after.results, replay.after.verdict);
    sayRerun(headline, detail);
    byId("rerun").textContent = "Run it again";
  } catch (error) {
    // Another card may have been opened in the meantime. It has its own say.
    if (opened?.card === card) {
      showWhatTheCardSays();
      sayRerun(signal.aborted ? "Stopped" : "It did not run", signal.aborted ? "You see what the card says again." : error.message);
    }
  } finally {
    byId("rerun").disabled = false;
    byId("stop").hidden = true;
    byId("result").removeAttribute("aria-busy");
  }
}

async function showFile(file) {
  if (file) await show(await file.text());
}

const showAddress = () => {
  if (location.hash.startsWith("#card=")) return show(location.href);
  if (!location.hash) showOpener();
  return undefined;
};

byId("rerun").addEventListener("click", rerun);
byId("stop").addEventListener("click", () => stop?.abort());
byId("card-file").addEventListener("change", (event) => showFile(event.target.files[0]));
byId("card-form").addEventListener("submit", (event) => {
  event.preventDefault();
  show(byId("card-input").value);
});
const drop = byId("drop");
for (const type of ["dragover", "dragleave", "drop"]) {
  drop.addEventListener(type, (event) => {
    event.preventDefault();
    drop.classList.toggle("over", type === "dragover");
    if (type === "drop") showFile(event.dataTransfer.files[0]);
  });
}
addEventListener("hashchange", showAddress);
await showAddress();
