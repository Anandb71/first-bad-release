// Draws the desk on the page and passes the visitor's clicks on to it. It holds no rules.

import { byId, copyFrom, el } from "../../site/app/dom.js";
import { RUN_ALL_UP_TO } from "../../site/repro-card/plan.js";
import { formatValue } from "../../site/repro-card/values.js";
import { tell } from "../../site/repro-card/verdict.js";
import { Lanes } from "./lanes.js";
import { telltales } from "./look-closer.js";
import { tellPolicy } from "./policy.js";
import { writeReply } from "./reply.js";
import { SAMPLES } from "./samples.js";

const HOW_IT_RUNS = "Your browser downloads every release from jsDelivr and runs the test twice on each. That usually takes a few seconds, and nothing gets installed.";

const day = (date) => new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

export class DeskView {
  #desk;
  #lanes = new Lanes(byId("lanes"), byId("lane-line"));

  constructor(desk) {
    this.#desk = desk;
    desk.addEventListener("card", () => this.#showCard());
    desk.addEventListener("check", () => this.#showCheck());
    desk.addEventListener("result", (event) => {
      this.#lanes.mark(event.detail);
      byId("decision-detail").textContent = this.#progress();
    });

    byId("policy").textContent = tellPolicy();
    byId("samples").append(...SAMPLES.map(({ id, label, about }) => el("button", { type: "button", class: "sample", data: { sample: id }, onclick: () => this.#take(() => desk.putSample(id)) },
      el("strong", {}, label), el("span", {}, about))));

    byId("card-form").addEventListener("submit", (event) => {
      event.preventDefault();
      this.#take(() => desk.put(byId("card-input").value));
    });
    byId("card-file").addEventListener("change", async ({ target }) => {
      const [file] = target.files;
      // The same file can be chosen again later, after somebody has changed it.
      target.value = "";
      if (file) await this.#take(async () => desk.put(await file.text()));
    });
    for (const type of ["dragover", "dragleave", "drop"]) {
      byId("card-form").addEventListener(type, (event) => {
        event.preventDefault();
        byId("card-form").classList.toggle("over", type === "dragover");
        const [file] = type === "drop" ? event.dataTransfer.files : [];
        if (file) this.#take(async () => desk.put(await file.text()));
      });
    }
    byId("check").addEventListener("click", () => this.#run());
    byId("stop").addEventListener("click", () => desk.stop());
    byId("clear").addEventListener("click", () => {
      desk.clear();
      byId("card-input").focus();
    });
    byId("copy-link").addEventListener("click", (event) => copyFrom(event.currentTarget, desk.link));
    byId("copy-reply").addEventListener("click", (event) => copyFrom(event.currentTarget, byId("reply-text").textContent));
    this.#showCard();
  }

  /** Put a card on the desk for the visitor and run it, since they asked for both with one click. */
  async #take(put) {
    byId("form-message").textContent = "";
    try {
      if (!await put()) return;
    } catch (error) {
      byId("form-message").textContent = error.message;
      return;
    }
    byId("desk").scrollIntoView({ block: "start" });
    byId("card-title").focus({ preventScroll: true });
    await this.#run();
  }

  async #run() {
    // The sheet says why when it does not run.
    await this.#desk.run().catch(() => {});
  }

  #showCard() {
    const { read, link, reporterLink } = this.#desk;
    byId("sheet").hidden = !read;
    byId("blank").hidden = Boolean(read);
    if (!read) {
      byId("desk").dataset.state = "empty";
      return;
    }
    const { card, results, verdict, sample } = read;
    const made = card.made ? `Repro card, made on ${day(card.made)}.` : "Repro card.";
    byId("card-made").textContent = SAMPLES.find((one) => one.id === sample)?.madeUp ? "Repro card, made up to try the desk." : made;
    byId("card-title").textContent = card.title;
    byId("card-claim").replaceChildren(el("span", { class: "code" }, card.package), ` The card says: ${tell(verdict).headline}`);
    byId("card-test").textContent = card.test;
    byId("card-expect").textContent = formatValue(card.expect);
    const words = telltales(card.test);
    byId("closer").textContent = words.length ? `This one speaks of ${list(words)}. Make sure that it does not fail on purpose.` : "I found none in this one. That does not make it a fair test.";
    byId("open-reporter").href = reporterLink;
    byId("copy-link").hidden = !link;
    this.#lanes.show(results);
    this.#showCheck();
  }

  #showCheck() {
    const { read, check, running } = this.#desk;
    if (!read) return;
    const decision = check?.decision;
    const state = running ? "checking" : decision ? (decision.accepted ? "accepted" : "refused") : check?.error ? "error" : "ready";
    byId("desk").dataset.state = state;
    byId("sheet").setAttribute("aria-busy", String(running));
    byId("check").disabled = running;
    byId("check").textContent = decision || check?.error ? "Run it again" : "Run it here and decide";
    byId("stop").hidden = !running;
    byId("stamp").hidden = !decision;
    byId("stamp").textContent = decision?.accepted ? "Accepted" : "Refused";
    byId("copy-reply").hidden = !decision;
    byId("reply").hidden = !decision;
    byId("reply-text").textContent = decision ? writeReply(decision, check.replay) : "";

    if (running) {
      this.#say("Running the test here.", check.versions.length ? this.#progress() : "Looking up the releases.");
      if (check.versions.length) this.#lanes.start(check.versions);
      else this.#lanes.show(read.results);
    } else if (decision) {
      this.#say(`${decision.accepted ? "Accepted" : "Refused"}. ${decision.headline}`, decision.detail, decision.next);
      if (check.replay) this.#showOutcome(check.replay);
    } else if (check?.error) {
      const stopped = check.error.startsWith("Stopped");
      this.#say(stopped ? "Stopped." : "The card was not checked.", stopped ? "Nothing was decided." : check.error);
      this.#lanes.show(read.results);
    } else {
      this.#say("Nothing is decided yet.", HOW_IT_RUNS);
    }
  }

  #showOutcome({ after: { results, verdict }, comparison: { differ } }) {
    const telling = verdict.firstBad ?? verdict.fixedIn ?? results.find((result) => result.state !== "pass")?.version ?? results.at(-1)?.version;
    this.#lanes.finish(results, differ.map((one) => one.version), telling);
  }

  #progress() {
    const { done, versions } = this.#desk.check;
    return versions.length > RUN_ALL_UP_TO ? `${done.size} releases so far. With ${versions.length} in all, only the ones that matter are run.` : `${done.size} of ${versions.length} releases, twice each.`;
  }

  #say(headline, detail, next = "") {
    byId("decision").textContent = headline;
    byId("decision-detail").textContent = detail;
    byId("decision-next").textContent = next;
  }
}

const list = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
