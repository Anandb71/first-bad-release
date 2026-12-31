// The two lanes: for every release, what the card says and right under it what happened here.
// Where the two do not agree the tile comes apart, so a false answer shows as a crack.

import { el, markOpen, walkWithKeys } from "../../site/app/dom.js";
import { RUN_ALL_UP_TO } from "../../site/repro-card/plan.js";
import { compareVersions } from "../../site/repro-card/releases.js";

const MARKS = { pass: "✓", fail: "✕", flaky: "~", skip: "?" };
const WORDS = { pass: "passes", fail: "fails", flaky: "changes its answer", skip: "could not run" };
const ROOMY = 40;

const decided = (result) => result?.state === "pass" || result?.state === "fail";

export class Lanes {
  #list;
  #line;
  /** Every release on the card or in the rerun, oldest first. */
  #versions = [];
  /** The results on the card and the ones from here, by version. */
  #said = new Map();
  #here = new Map();
  /** The releases that answered differently, once the rerun is over. */
  #differ = null;
  /** ready, running or done */
  #phase = "ready";
  #selected = null;

  /** list: an ol for the tiles. line: where the chosen release is told in words. */
  constructor(list, line) {
    this.#list = list;
    this.#line = line;
    list.addEventListener("click", (event) => this.#choose(event.target.closest("li")?.dataset.version));
    walkWithKeys(list, (tile) => this.#choose(tile.dataset.version));
  }

  /** Draw a card that has not run here. */
  show(results) {
    this.#said = byVersion(results);
    this.#here = new Map();
    this.#versions = results.map((result) => result.version);
    this.#differ = null;
    this.#phase = "ready";
    this.#selected = null;
    this.#line.textContent = "";
    this.#draw();
  }

  /** The rerun has started and knows its releases. Some may be newer than the card. */
  start(versions) {
    this.#versions = [...new Set([...this.#versions, ...versions])].sort(compareVersions);
    this.#phase = "running";
    this.#draw();
  }

  /** One release has run here. */
  mark(result) {
    this.#here.set(result.version, result);
    const tile = this.#list.querySelector(`[data-version="${CSS.escape(result.version)}"]`);
    if (tile) tile.replaceWith(this.#tile(result.version));
    else this.#draw();
  }

  /** The rerun is over. differ lists the releases that gave another answer than on the card. */
  finish(results, differ, telling) {
    this.#here = byVersion(results);
    this.#versions = [...new Set([...this.#versions, ...results.map((result) => result.version)])].sort(compareVersions);
    this.#differ = new Set(differ);
    this.#phase = "done";
    this.#draw();
    this.#choose(differ[0] ?? telling);
  }

  #draw() {
    const everyone = this.#versions.length <= RUN_ALL_UP_TO;
    const tiles = [];
    let left = 0;
    const closeGap = () => {
      if (left) tiles.push(el("li", { class: "gap" }, el("span", {}, String(left), el("span", { class: "visually-hidden" }, " not run"))));
      left = 0;
    };
    for (const version of this.#versions) {
      if (!everyone && !this.#said.has(version) && !this.#here.has(version)) {
        left += 1;
        continue;
      }
      closeGap();
      tiles.push(this.#tile(version));
    }
    closeGap();
    this.#list.classList.toggle("dense", tiles.length > ROOMY);
    this.#list.replaceChildren(...tiles);
    const open = this.#list.querySelector('[aria-pressed="true"]') ?? this.#list.querySelector("button");
    if (open) open.tabIndex = 0;
  }

  #tile(version) {
    const [said, here] = [this.#said.get(version), this.#here.get(version)];
    const apart = this.#differ ? this.#differ.has(version) : decided(said) && decided(here) && said.state !== here.state;
    const major = version.split(".")[0];
    const opens = this.#versions[this.#versions.indexOf(version) - 1]?.split(".")[0] !== major;
    const half = (name, result, otherwise) => el("span", { class: `half ${name}`, data: { state: result?.state ?? otherwise }, "aria-hidden": "true" }, MARKS[result?.state] ?? "");
    return el("li", { data: { version, ...(apart ? { apart: "yes" } : {}), ...(opens ? { major } : {}) } },
      el("button", { type: "button", tabIndex: -1, title: version, "aria-pressed": String(version === this.#selected) },
        el("span", { class: "version" }, version),
        half("said", said, "none"),
        half("here", here, this.#phase === "running" ? "waiting" : "none"),
        el("span", { class: "visually-hidden" }, this.#tell(version, true))));
  }

  /** What is known about one release. short leaves the answers out. */
  #tell(version, short = false) {
    const [said, here] = [this.#said.get(version), this.#here.get(version)];
    const words = ({ state, says }) => (short ? `${WORDS[state]}.` : `${WORDS[state]}: it ${says}${/[.!?…]$/.test(says) ? "" : "."}`);
    const waiting = { ready: "", running: " Here it has not run yet.", done: " It was not run here." }[this.#phase];
    return `${said ? `On the card it ${words(said)}` : "It is not on the card."}${here ? ` Here it ${words(here)}` : waiting}`;
  }

  #choose(version) {
    if (!version) return;
    this.#selected = version;
    markOpen(this.#list, (tile) => tile.dataset.version === version);
    this.#line.replaceChildren(el("strong", {}, version), ` ${this.#tell(version)}`);
  }
}

/** The results that have something to say. A release that was not run has not. */
const byVersion = (results) => new Map(results.filter((result) => result.state !== "not-run").map((result) => [result.version, result]));
