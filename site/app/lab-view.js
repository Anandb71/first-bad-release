// Draws the lab on the page and passes the visitor's clicks on to it. It holds no rules.

import { cardFileName, writeCard } from "../repro-card/card.js";
import { tell } from "../repro-card/verdict.js";
import { typeHint } from "./bench.js";
import { byId, copyFrom, download, el, isLocalAddress } from "./dom.js";
import { EXAMPLES } from "./examples.js";
import { ReleaseStrip } from "./strip.js";

export class LabView {
  #lab;
  #strip = new ReleaseStrip(byId("strip"), byId("strip-line"));
  #form = byId("bug-form");
  #review;
  #told = null;

  /** review(draft) shows an issue draft and gives true when the visitor wants to open it. */
  constructor(lab, { review }) {
    this.#lab = lab;
    this.#review = review;
    lab.addEventListener("bug", () => this.#showBug());
    lab.addEventListener("sweep", () => this.#showSweep());
    lab.addEventListener("result", (event) => this.#showResult(event.detail));

    this.#form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.#run(Object.fromEntries(new FormData(this.#form)));
    });
    for (const button of document.querySelectorAll("[data-example]")) {
      button.addEventListener("click", () => this.#run({ ...EXAMPLES.find((example) => example.id === button.dataset.example) }));
    }
    byId("stop").addEventListener("click", () => lab.stop());
    byId("copy-link").addEventListener("click", (event) => copyFrom(event.currentTarget, lab.sweep.link));
    byId("save-file").addEventListener("click", () => download(cardFileName(lab.sweep.card), writeCard(lab.sweep.card)));
    byId("draft-issue").addEventListener("click", () => this.#draftIssue());
    this.#showBug();
  }

  async #run(bug) {
    byId("form-message").textContent = "";
    try {
      const sweep = this.#lab.run(bug);
      // The visitor pressed a button, maybe far down the page. Show them what it started.
      byId("result").scrollIntoView({ block: "nearest" });
      await sweep;
    } catch (error) {
      // A sweep that failed says why in the band. The rest is about the form.
      if (this.#lab.sweep?.error !== error.message) byId("form-message").textContent = error.message;
    }
  }

  async #draftIssue() {
    try {
      if (await this.#review(this.#lab.draftIssue())) this.#lab.openIssue();
    } catch (error) {
      byId("card-hint").textContent = error.message;
    }
  }

  #showBug() {
    const { bug } = this.#lab;
    for (const field of ["title", "package", "test", "expect", "from", "to"]) this.#form.elements[field].value = bug[field] ?? "";
    if (bug.from || bug.to) byId("bug-range").open = true;
  }

  #showSweep() {
    const { sweep } = this.#lab;
    const { running, versions, results, verdict, error, bug } = sweep;
    byId("run").disabled = running;
    byId("stop").hidden = !running;
    for (const button of document.querySelectorAll("[data-example]")) button.disabled = running;
    const band = byId("result");
    band.dataset.status = running ? "running" : error ? "error" : verdict.status;
    band.setAttribute("aria-busy", String(running));
    byId("subject").textContent = [bug.package, versions.length ? `${versions.length} releases` : "", bug.title].filter(Boolean).join(" · ");

    if (running) {
      // Shown on the first call for the empty strip, and again once the releases are known.
      this.#strip.show(versions);
      this.#say(versions.length ? "Running the test." : "Looking up the releases.", versions.length ? this.#progress() : "");
    } else if (error) {
      this.#say(error.startsWith("Stopped") ? "Stopped." : "That did not run.", error.replace(/^Stopped\. /, ""));
    } else if (this.#told !== sweep) {
      // Later news about this sweep, such as its notes, must not close the cell a visitor opened.
      this.#told = sweep;
      const { headline, detail } = tell(verdict);
      this.#say(headline, [detail, typeHint(sweep.expected, results.find((result) => result.state === "fail")?.outcome)].filter(Boolean).join(" "));
      if (results.length) this.#strip.finish(results, verdict);
    }
    this.#showGates();
    this.#showNotes();
    this.#showCard();
    byId("aftermath").hidden = byId("notes").hidden && byId("card").hidden;
  }

  #showResult(result) {
    this.#strip.mark(result);
    byId("verdict-detail").textContent = this.#progress();
  }

  #progress() {
    const { done, versions } = this.#lab.sweep;
    return versions.length > 150 ? `${done.size} releases so far. With ${versions.length} in all, only the ones that narrow it down are run.` : `${done.size} of ${versions.length} releases, twice each.`;
  }

  #say(headline, detail) {
    byId("verdict").textContent = headline;
    byId("verdict-detail").textContent = detail;
  }

  /** The three things a verdict needs, and whether this sweep has them. */
  #showGates() {
    const { running, verdict } = this.#lab.sweep;
    const gates = byId("gates");
    gates.hidden = running || !verdict || (!verdict.newestRun && verdict.status !== "nothing-ran");
    if (gates.hidden) return;
    const { pass, fail, flaky, skip, notRun } = verdict.counts;
    const gate = (met, text, count) => el("li", { data: { met: met ? "yes" : "no" } }, el("strong", {}, text), ` ${count}`);
    gates.replaceChildren(
      gate(pass > 0, "A release passes.", pass === 1 ? "1 does" : `${pass || "None"} do`),
      gate(fail > 0, "A release fails.", fail === 1 ? "1 does" : `${fail || "None"} do`),
      gate(!flaky && pass + fail > 0, "The answers repeat.", flaky ? `${flaky} changed on the second run` : pass + fail ? `Every release ${skip || notRun ? "that ran did so" : "ran"} twice` : "Nothing ran"),
    );
  }

  #showNotes() {
    const { running, notes, bug } = this.#lab.sweep;
    byId("notes").hidden = running || !notes.length;
    byId("notes-list").replaceChildren(...notes.map((note) => el("article", { class: "note" },
      el("h3", {}, el("span", { class: "code" }, `${bug.package} ${note.version}`), note.date ? el("time", { datetime: note.date }, showDate(note.date)) : null),
      note.loading ? el("p", { class: "hint" }, "Reading the notes.") : el("p", { class: note.found ? "note-text" : "hint" }, note.found ? note.text : note.reason),
      el("p", { class: "note-links" },
        note.link ? el("a", { href: note.link, target: "_blank", rel: "noopener" }, "Read it at the source") : null,
        note.compare ? el("a", { href: note.compare, target: "_blank", rel: "noopener" }, "See the code changes") : null))));
  }

  #showCard() {
    const { running, card, link, repository } = this.#lab.sweep;
    byId("card").hidden = running || !card;
    if (byId("card").hidden) return;
    byId("copy-link").hidden = !link;
    byId("open-card").hidden = !link;
    byId("draft-issue").hidden = !repository;
    if (link) byId("open-card").href = link;
    byId("card-hint").textContent = !link
      ? "This card is too long for a link. Download the file and send that."
      : isLocalAddress(link) ? "This copy of the site runs on your computer, so the link opens only here. To send the card to someone, download it." : "";
  }
}

function showDate(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
