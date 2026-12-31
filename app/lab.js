// The state of the page: the bug in the editor, the last sweep and what came out of it.
//
// The page's own buttons and the site's agents both go through these methods, so whatever
// an agent does here happens in front of the visitor.

import { Bench, cardFrom, isLocalAddress, reportSweep } from "./bench.js";
import { EXAMPLES } from "./examples.js";
import { askDesk } from "./handoff.js";
import { draftIssue } from "./issue.js";

const FIELDS = ["title", "package", "test", "expect", "from", "to"];

/** A bug with all of its fields. The ones that were not given are empty. */
const whole = (bug) => Object.fromEntries(FIELDS.map((field) => [field, typeof bug[field] === "string" ? bug[field] : ""]));

const sameBug = (one, other, fields = FIELDS) => fields.every((field) => one[field] === other[field]);

/**
 * Events:
 *   bug     the editor holds something new
 *   sweep   a sweep was asked for, started, ended or learned more, or it was refused, or
 *           there is news about its card from the maintainer's site
 *   result  one release finished; detail is its result
 */
export class Lab extends EventTarget {
  #bench;
  #stop = null;
  #handoff = null;
  #openTab;
  #askDesk;
  #typed = false;

  /** What the editor holds, also while the visitor is typing. */
  bug = whole(EXAMPLES[0]);
  /** What the visitor had typed before an example, a card or an agent took its place, or null. */
  replaced = null;
  /** The bug whose sweep is about to start, while its releases are looked up, or null. */
  starting = null;
  /** The last sweep that started, or null. */
  sweep = null;
  /** Why the last sweep that was asked for did not start, or "". */
  refusal = "";

  constructor({ bench = new Bench(), openTab = openInNewTab, desk = askDesk } = {}) {
    super();
    this.#bench = bench;
    this.#openTab = openTab;
    this.#askDesk = desk;
  }

  get bench() {
    return this.#bench;
  }

  get running() {
    return Boolean(this.starting || this.sweep?.running);
  }

  /** The visitor changed the editor. */
  type(fields) {
    const next = whole({ ...this.bug, ...fields });
    if (sameBug(next, this.bug)) return;
    this.bug = next;
    this.#typed = true;
    this.#tell("bug");
  }

  /** Put a bug from somewhere else in the editor: an example, a card or an agent's test. */
  edit(bug) {
    const next = whole(bug);
    if (sameBug(next, this.bug)) return;
    if (this.#typed) this.replaced = this.bug;
    this.#typed = false;
    this.bug = next;
    this.#tell("bug");
  }

  /** Bring back what the visitor had typed. */
  putBack() {
    if (!this.replaced) return;
    [this.bug, this.replaced] = [this.replaced, null];
    this.#typed = true;
    this.#tell("bug");
  }

  /** The editor's side of the page as plain data, for restore(). */
  snapshot() {
    return { bug: this.bug, typed: this.#typed, replaced: this.replaced };
  }

  /** Bring a snapshot back, after the page was loaded again. */
  restore({ bug, typed, replaced }) {
    this.bug = whole(bug);
    this.#typed = Boolean(typed);
    this.replaced = replaced ? whole(replaced) : null;
    this.#tell("bug");
  }

  /**
   * Run a bug on every release: the one given here, or else the one in the editor.
   *
   * Everything is checked first. When it cannot start, it throws the reason in plain words,
   * and the editor and the last result stay as they are. Gives the finished sweep.
   */
  async run(given = null, { signal } = {}) {
    if (this.running) throw new Error("A sweep is already running. Wait for it, or stop it first.");
    const bug = given ? whole(given) : this.bug;
    const stop = new AbortController();
    const abort = () => stop.abort(signal.reason);
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
    this.#stop = stop;
    this.starting = bug;
    this.refusal = "";
    this.#tell("sweep");
    const sweep = { running: true, results: [], done: new Map(), verdict: null, error: "", notes: [], card: null, link: null, repository: null, desk: null };
    const start = (facts) => {
      // The card this was about is about to leave the page.
      this.#handoff?.abort();
      Object.assign(sweep, facts);
      if (given) this.edit(given);
      this.starting = null;
      this.sweep = sweep;
      this.#tell("sweep");
    };
    // Looked up alongside the sweep, so an issue can be drafted later without a wait.
    const repository = this.#bench.repositoryOf(bug.package).then((found) => ({ repository: found }), () => ({ repositoryUnknown: true }));
    try {
      const facts = await this.#bench.sweep(bug, {
        signal: stop.signal,
        onStart: start,
        onResult: (result) => {
          sweep.done.set(result.version, result);
          this.#tell("result", result);
        },
      });
      // A test that cannot be read has a verdict without a single run.
      if (this.starting) start(facts);
      Object.assign(sweep, facts, await repository);
      await this.#makeCard(sweep);
    } catch (error) {
      const reason = stop.signal.aborted ? "Stopped. Nothing was decided." : error.message;
      if (this.starting) this.refusal = reason;
      else sweep.error = reason;
      throw new Error(reason);
    } finally {
      this.starting = null;
      sweep.running = false;
      signal?.removeEventListener("abort", abort);
      this.#tell("sweep");
    }
    this.#learnMore(sweep);
    return sweep;
  }

  stop() {
    this.#stop?.abort();
  }

  /** Give the card a title and its link. */
  async saveCard({ title } = {}) {
    const { sweep } = this;
    if (!sweep?.card) throw new Error("There is no bug to put on a card yet. Sweep the releases with a test that fails in at least one of them.");
    if (title?.trim()) {
      sweep.bug = { ...sweep.bug, title: title.trim() };
      await this.#makeCard(sweep);
      this.#tell("sweep");
    }
    return sweep;
  }

  /** Draft an issue for the last sweep. Nothing is opened. */
  draftIssue({ title } = {}) {
    if (!this.sweep?.card) throw new Error("There is no bug to report yet. Sweep the releases with a test that fails in at least one of them.");
    return draftIssue({ ...this.sweep, title });
  }

  /**
   * Open GitHub's own form with a draft in it. The visitor files it, or closes the tab.
   *
   * It takes the draft the visitor has read. The page may show another sweep by now.
   */
  openIssue(draft) {
    if (!this.#openTab(draft.url)) throw new Error("The browser blocked the new tab. Allow popups for this page and try again.");
  }

  /**
   * Have the card checked on the maintainer's site. The visitor has said yes to that.
   *
   * sweep.desk says how it goes: {asking}, then {accepted, headline, detail, link} or {error}.
   */
  async takeToDesk() {
    const { sweep } = this;
    if (!sweep?.card) throw new Error("There is no card to hand over yet. Sweep the releases with a test that fails in at least one of them.");
    if (sweep.desk?.asking) return;
    const { signal } = this.#handoff = new AbortController();
    const news = (desk) => {
      sweep.desk = desk;
      if (this.sweep === sweep) this.#tell("sweep");
    };
    news({ asking: true });
    try {
      news(await this.#askDesk(sweep.card, { signal }));
    } catch (error) {
      news(signal.aborted ? null : { error: error.message });
    }
  }

  /** What an agent sees when it looks at the page. */
  describe() {
    const { bug, sweep, running, refusal } = this;
    return {
      ...bug,
      running,
      ...(refusal ? { didNotStart: refusal } : {}),
      lastSweep: sweep?.verdict ? { ...reportSweep(sweep), sameAsEditor: sameBug(sweep.bug, bug, FIELDS.slice(1)) } : null,
      card: sweep?.card ? { title: sweep.card.title, note: whereIsCard(sweep) } : null,
      examples: EXAMPLES.map(({ package: name, title, test, expect }) => ({ package: name, title, test, expect })),
    };
  }

  async #makeCard(sweep) {
    Object.assign(sweep, await cardFrom(sweep));
  }

  /** Read the notes of the releases the verdict names. The verdict does not wait for them. */
  async #learnMore(sweep) {
    const { breaks, fixedIn } = sweep.verdict;
    const named = [...new Set([...breaks.slice(0, 2).flatMap((one) => [one.firstBad, one.fixedIn]), fixedIn])].filter(Boolean).slice(0, 3);
    if (!named.length) return;
    sweep.notes = named.map((version) => ({ version, loading: true }));
    if (this.sweep === sweep) this.#tell("sweep");
    const failed = (version) => ({ version, found: false, text: "", link: null, reason: "The release notes could not be read. Check your connection." });
    sweep.notes = await Promise.all(named.map((version) => this.#bench.readNotes({ package: sweep.bug.package, version }).catch(() => failed(version))));
    // The visitor may have started another sweep in the meantime.
    if (this.sweep === sweep) this.#tell("sweep");
  }

  #tell(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}

/**
 * How a visitor gets at the card on the page. An agent passes this on and not the link, since
 * a model does not copy hundreds of random letters without a mistake.
 */
export function whereIsCard({ link }) {
  if (!link) return "The card is on the page, under the verdict. It is too long for a link, so the visitor has to press \"Download the card\".";
  const buttons = "The card is on the page, under the verdict. Buttons there copy its link, download it and open it.";
  return isLocalAddress(link) ? `${buttons} This copy of the site runs on the visitor's own computer, so the link opens only there. To send the card to someone, they download it.` : buttons;
}

/** Open a tab that cannot reach back to this page. False when the browser blocks it. */
function openInNewTab(url) {
  const tab = window.open("about:blank", "_blank");
  if (!tab) return false;
  tab.opener = null;
  tab.location.href = url;
  return true;
}

/** The one lab on the page. */
export const lab = new Lab();
