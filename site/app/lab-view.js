// Draws the lab on the page and passes the visitor's clicks on to it. It holds no rules.

import { cardFileName, writeCard } from "../repro-card/card.js";
import { RUN_ALL_UP_TO } from "../repro-card/plan.js";
import { tell } from "../repro-card/verdict.js";
import { isLocalAddress, typeHint } from "./bench.js";
import { byId, copyFrom, download, el } from "./dom.js";
import { EXAMPLES } from "./examples.js";
import { DESK } from "./sites.js";
import { ReleaseStrip } from "./strip.js";

export class LabView {
  #lab;
  #strip = new ReleaseStrip(byId("strip"), byId("strip-line"));
  #form = byId("bug-form");
  #review;
  #reviewHandoff;
  #told = null;
  #toldDesk;
  /** What the band says before the first sweep. */
  #opening = { subject: byId("subject").textContent, headline: byId("verdict").textContent, detail: byId("verdict-detail").textContent };

  /**
   * review(draft) shows an issue draft and gives true when the visitor wants to open it.
   * reviewHandoff(card) does the same for a card that is about to go to the maintainer's site.
   */
  constructor(lab, { review, reviewHandoff }) {
    this.#lab = lab;
    this.#review = review;
    this.#reviewHandoff = reviewHandoff;
    lab.addEventListener("bug", () => this.#showBug());
    lab.addEventListener("sweep", () => this.#showSweep());
    lab.addEventListener("result", (event) => this.#showResult(event.detail));

    const typed = () => lab.type(Object.fromEntries(new FormData(this.#form)));
    this.#form.addEventListener("input", typed);
    this.#form.addEventListener("submit", (event) => {
      event.preventDefault();
      // A browser may fill in a form without an input event, so take what it says now.
      typed();
      this.#run();
    });
    for (const button of document.querySelectorAll("[data-example]")) {
      button.addEventListener("click", () => this.#run(EXAMPLES.find((example) => example.id === button.dataset.example)));
    }
    byId("put-back").addEventListener("click", () => {
      lab.putBack();
      // The button is gone now, and the focus should not go with it.
      byId("bug-test").focus();
    });
    byId("stop").addEventListener("click", () => lab.stop());
    byId("copy-link").addEventListener("click", (event) => copyFrom(event.currentTarget, lab.sweep.link));
    byId("save-file").addEventListener("click", () => download(cardFileName(lab.sweep.card), writeCard(lab.sweep.card)));
    byId("draft-issue").addEventListener("click", () => this.#draftIssue());
    byId("ask-desk").addEventListener("click", () => this.#askDesk());
    this.#showBug();
  }

  async #run(bug) {
    byId("form-message").textContent = "";
    // The band says why when it does not run.
    const sweep = this.#lab.run(bug).catch(() => {});
    // The visitor pressed a button, maybe far down the page. Show them what it started.
    byId("result").scrollIntoView({ block: "nearest" });
    await sweep;
  }

  async #draftIssue() {
    try {
      const draft = this.#lab.draftIssue();
      if (await this.#review(draft)) this.#lab.openIssue(draft);
    } catch (error) {
      byId("card-hint").textContent = error.message;
    }
  }

  async #askDesk() {
    const { sweep } = this.#lab;
    // Another sweep may be on the page by the time they have read it.
    if (await this.#reviewHandoff(sweep.card) && this.#lab.sweep === sweep) await this.#lab.takeToDesk();
  }

  #showBug() {
    const { bug, replaced } = this.#lab;
    for (const [name, text] of Object.entries(bug)) {
      const field = this.#form.elements[name];
      // Writing to a field moves the cursor, so the one the visitor types in is left alone.
      if (field.value !== text) field.value = text;
    }
    if (bug.from || bug.to) byId("bug-range").open = true;
    byId("replaced").hidden = !replaced;
  }

  #showSweep() {
    const { starting, sweep, running, refusal } = this.#lab;
    byId("run").disabled = running;
    byId("stop").hidden = !running;
    for (const button of document.querySelectorAll("[data-example]")) button.disabled = running;
    const band = byId("result");
    band.dataset.status = running ? "running" : !sweep ? "idle" : sweep.error ? "error" : sweep.verdict.status;
    band.setAttribute("aria-busy", String(running));
    byId("refusal").textContent = refusal && `${refusal.startsWith("Stopped") ? "" : "That did not run. "}${refusal}${sweep ? " What you see here is still the last result." : ""}`;

    byId("subject").textContent = starting ? starting.package : sweep ? [sweep.bug.package, `${sweep.versions.length} releases`, sweep.bug.title].filter(Boolean).join(" · ") : this.#opening.subject;

    if (starting || !sweep) {
      this.#say(starting ? "Looking up the releases." : this.#opening.headline, starting ? "" : this.#opening.detail);
      this.#strip.show([]);
    } else if (sweep !== this.#told) {
      this.#tellSweep(sweep);
    }
    // Later news about a finished sweep, such as its notes, must not close the cell a visitor opened.
    const finished = running || !sweep ? null : sweep;
    this.#told = finished;
    this.#showGates(finished);
    this.#showNotes(finished);
    this.#showCard(finished);
    byId("aftermath").hidden = byId("notes").hidden && byId("card").hidden;
  }

  #tellSweep({ running, versions, done, results, verdict, error, expected }) {
    if (running) {
      this.#strip.show(versions);
      this.#say("Running the test.", this.#progress());
    } else if (error) {
      this.#strip.show(versions, [...done.values()]);
      this.#say(error.startsWith("Stopped") ? "Stopped." : "That did not run.", error.replace(/^Stopped\. /, ""));
    } else {
      const { headline, detail } = tell(verdict);
      const hint = typeHint(expected, results.find((result) => result.state === "fail")?.outcome);
      this.#say(headline, [detail, hint].filter(Boolean).join(" "));
      this.#strip.show(results.length ? versions : []);
      if (results.length) this.#strip.finish(results, verdict);
    }
  }

  #showResult(result) {
    this.#strip.mark(result);
    byId("verdict-detail").textContent = this.#progress();
  }

  #progress() {
    const { done, versions } = this.#lab.sweep;
    return versions.length > RUN_ALL_UP_TO ? `${done.size} releases so far. With ${versions.length} in all, only the ones that narrow it down are run.` : `${done.size} of ${versions.length} releases, twice each.`;
  }

  #say(headline, detail) {
    byId("verdict").textContent = headline;
    byId("verdict-detail").textContent = detail;
  }

  /** The three things a verdict needs, and whether a finished sweep has them. */
  #showGates(sweep) {
    const verdict = sweep?.verdict;
    const gates = byId("gates");
    gates.hidden = !verdict || (!verdict.newestRun && verdict.status !== "nothing-ran");
    if (gates.hidden) return;
    const { pass, fail, flaky, skip, notRun } = verdict.counts;
    const gate = (met, text, count) => el("li", { data: { met: met ? "yes" : "no" } }, el("strong", {}, text), ` ${count}`);
    gates.replaceChildren(
      gate(pass > 0, "A release passes.", pass === 1 ? "1 does" : `${pass || "None"} do`),
      gate(fail > 0, "A release fails.", fail === 1 ? "1 does" : `${fail || "None"} do`),
      gate(!flaky && pass + fail > 0, "The answers repeat.", flaky ? `${flaky} changed on the second run` : pass + fail ? `Every release ${skip || notRun ? "that ran did so" : "ran"} twice` : "Nothing ran"),
    );
  }

  #showNotes(sweep) {
    const { notes, bug } = sweep ?? { notes: [] };
    byId("notes").hidden = !notes.length;
    byId("notes-list").replaceChildren(...notes.map((note) => el("article", { class: "note" },
      el("h3", {}, el("span", { class: "code" }, `${bug.package} ${note.version}`), note.date ? el("time", { datetime: note.date }, showDate(note.date)) : null),
      note.loading ? el("p", { class: "hint" }, "Reading the notes.") : el("p", { class: note.found ? "note-text" : "hint" }, note.found ? note.text : note.reason),
      note.remark ? el("p", { class: "hint" }, note.remark) : null,
      el("p", { class: "note-links" },
        note.link ? el("a", { href: note.link, target: "_blank", rel: "noopener" }, "Read it at the source") : null,
        note.compare ? el("a", { href: note.compare, target: "_blank", rel: "noopener" }, "See the code changes") : null))));
  }

  #showCard(sweep) {
    byId("card").hidden = !sweep?.card;
    if (!sweep?.card) return;
    const { link, repository } = sweep;
    byId("copy-link").hidden = !link;
    byId("open-card").hidden = !link;
    byId("draft-issue").hidden = !repository;
    if (link) byId("open-card").href = link;
    byId("card-hint").textContent = !link
      ? "This card is too long for a link. Download the file and send that."
      : isLocalAddress(link) ? "This copy of the site runs on your computer, so the link opens only here. To send the card to someone, download it." : "";
    this.#showDesk(sweep.desk);
  }

  /** What the maintainer's site made of the card. Its words are shown as text, like all others. */
  #showDesk(desk) {
    if (desk === this.#toldDesk) return;
    this.#toldDesk = desk;
    byId("ask-desk").disabled = Boolean(desk?.asking);
    const answer = byId("desk-answer");
    answer.dataset.state = !desk ? "none" : desk.asking ? "asking" : desk.error ? "error" : desk.accepted ? "accepted" : "refused";
    answer.replaceChildren(...(!desk ? []
      : desk.asking ? [`${DESK.name} is running the card again, in a hidden frame on this page.`]
        : desk.error ? [desk.error]
          : [el("strong", {}, `${DESK.name} ${desk.accepted ? "accepts" : "refuses"} this card.`), ` ${desk.headline} ${desk.detail} `, el("a", { href: desk.link, target: "_blank", rel: "noopener" }, `Open it on ${DESK.name}`)]));
  }
}

function showDate(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
