// The release strip: one cell for each release, oldest first. A release that fails the
// test drops out of line, so a break shows as a fault in the strip and not only as red.

import { RUN_ALL_UP_TO } from "../repro-card/plan.js";
import { el } from "./dom.js";

const WORDS = { waiting: "waiting", pass: "passes", fail: "fails", flaky: "changes its answer", skip: "could not run", "not-run": "not run" };
const MARKS = { pass: "✓", fail: "✕", flaky: "~", skip: "?", "not-run": "·" };
const FLAGS = { broke: "broke", fixed: "fixed" };
const ROOMY = 48;

export class ReleaseStrip {
  #list;
  #line;
  #versions = [];
  #results = new Map();
  #flags = new Map();
  #selected = null;

  /** list: an ol for the cells. line: where the chosen release's answer is written. */
  constructor(list, line) {
    this.#list = list;
    this.#line = line;
    list.addEventListener("click", (event) => this.#choose(event.target.closest("li")?.dataset.version));
    list.addEventListener("keydown", (event) => this.#move(event));
  }

  /** Draw the strip from the start. results holds what is known already. */
  show(versions, results = []) {
    this.#versions = versions;
    this.#results = new Map(results.filter((result) => result.state !== "not-run").map((result) => [result.version, result]));
    this.#flags = new Map();
    this.#selected = null;
    this.#draw();
    this.#line.textContent = "";
  }

  /** Fill in one release. */
  mark(result) {
    this.#results.set(result.version, result);
    const cell = this.#list.querySelector(`[data-version="${CSS.escape(result.version)}"]`);
    if (cell) cell.replaceWith(this.#cell(result.version));
    else this.#draw();
  }

  /** Flag the releases a verdict names, and open the first of them. */
  finish(results, verdict) {
    this.show(this.#versions, results);
    for (const { firstBad, fixedIn } of verdict.breaks) {
      this.#flags.set(firstBad, "broke");
      if (fixedIn) this.#flags.set(fixedIn, "fixed");
    }
    if (verdict.fixedIn) this.#flags.set(verdict.fixedIn, "fixed");
    this.#draw();
    const telling = verdict.firstBad ?? verdict.fixedIn ?? results.find((result) => ["fail", "flaky", "skip"].includes(result.state))?.version ?? results.at(-1)?.version;
    this.#choose(telling);
  }

  #draw() {
    const everyone = this.#versions.length <= RUN_ALL_UP_TO;
    const cells = [];
    let left = [];
    const closeGap = () => {
      if (left.length) cells.push(el("li", { class: "gap", title: `${left.length} not run` }, el("span", {}, String(left.length), el("span", { class: "visually-hidden" }, " not run"))));
      left = [];
    };
    for (const version of this.#versions) {
      if (!everyone && !this.#results.has(version)) {
        left.push(version);
        continue;
      }
      closeGap();
      cells.push(this.#cell(version));
    }
    closeGap();
    this.#list.classList.toggle("dense", cells.length > ROOMY);
    this.#list.replaceChildren(...cells);
    // One stop for the Tab key. The arrow keys go from release to release.
    const open = this.#list.querySelector('[aria-pressed="true"]') ?? this.#list.querySelector("button");
    if (open) open.tabIndex = 0;
  }

  #cell(version) {
    const state = this.#results.get(version)?.state ?? "waiting";
    const flag = this.#flags.get(version);
    const major = version.split(".")[0];
    const opens = this.#versions[this.#versions.indexOf(version) - 1]?.split(".")[0] !== major;
    return el("li", { data: { version, state, ...(flag ? { flag } : {}), ...(opens ? { major } : {}) } },
      flag ? el("span", { class: "flag" }, FLAGS[flag], el("span", {}, " here")) : null,
      el("button", { type: "button", tabIndex: -1, title: `${version} ${WORDS[state]}`, "aria-pressed": String(version === this.#selected), disabled: state === "waiting" },
        el("span", { class: "version" }, version),
        el("span", { class: "mark", "aria-hidden": "true" }, MARKS[state] ?? ""),
        el("span", { class: "visually-hidden" }, WORDS[state])));
  }

  #choose(version) {
    const result = this.#results.get(version);
    if (!result) return;
    this.#selected = version;
    for (const button of this.#list.querySelectorAll("button")) {
      const open = button.parentElement.dataset.version === version;
      button.setAttribute("aria-pressed", String(open));
      button.tabIndex = open ? 0 : -1;
    }
    this.#line.replaceChildren(el("strong", {}, version), ` ${WORDS[result.state]}. It ${result.says}${/[.!?]$/.test(result.says) ? "" : "."}`);
  }

  #move(event) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const buttons = [...this.#list.querySelectorAll("button:enabled")];
    const at = buttons.indexOf(event.target);
    const next = event.key === "Home" ? buttons[0] : event.key === "End" ? buttons.at(-1) : step && buttons[at + step];
    if (at < 0 || !next) return;
    event.preventDefault();
    next.focus();
    this.#choose(next.parentElement.dataset.version);
  }
}
