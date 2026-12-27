// The state of the page: the bug in the editor, the last sweep and what came out of it.
//
// The page's own buttons and the site's agents both go through these methods, so whatever
// an agent does here happens in front of the visitor.

import { Bench, cardFrom, reportSweep } from "./bench.js";
import { EXAMPLES } from "./examples.js";
import { draftIssue } from "./issue.js";

const FIELDS = ["title", "package", "test", "expect", "from", "to"];

const pick = (from) => Object.fromEntries(FIELDS.filter((field) => typeof from[field] === "string").map((field) => [field, from[field]]));

/**
 * Events:
 *   bug     the editor holds something new
 *   sweep   a sweep started, ended, failed or learned more
 *   result  one release finished; detail is its result
 */
export class Lab extends EventTarget {
  #bench;
  #stop = null;
  #openTab;

  bug = { from: "", to: "", ...pick(EXAMPLES[0]) };
  sweep = null;

  constructor({ bench = new Bench(), openTab = openInNewTab } = {}) {
    super();
    this.#bench = bench;
    this.#openTab = openTab;
  }

  get bench() {
    return this.#bench;
  }

  /** Put a bug in the editor. Fields that are left out are cleared, except the package. */
  edit(changes) {
    const fresh = changes.package !== undefined && changes.package !== this.bug.package ? { title: "", test: "", expect: "", from: "", to: "" } : {};
    this.bug = { ...this.bug, ...fresh, ...pick(changes) };
    this.#tell("bug");
  }

  /**
   * Run the bug in the editor on every release, after any changes given here.
   *
   * Gives the finished sweep. Throws in plain words when it cannot start.
   */
  async run(changes = {}, { signal } = {}) {
    if (this.sweep?.running) throw new Error("A sweep is already running. Wait for it, or stop it first.");
    if (Object.keys(pick(changes)).length) this.edit({ from: "", to: "", ...changes });
    const stop = new AbortController();
    const abort = () => stop.abort(signal.reason);
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
    this.#stop = stop;
    const sweep = { bug: { ...this.bug }, running: true, versions: [], results: [], done: new Map(), verdict: null, error: "", notes: [], card: null, link: null, repository: null };
    this.sweep = sweep;
    this.#tell("sweep");
    // Looked up alongside the sweep, so an issue can be drafted later without a wait.
    const repository = this.#bench.repositoryOf(sweep.bug.package).catch(() => null);
    try {
      Object.assign(sweep, await this.#bench.sweep(sweep.bug, {
        signal: stop.signal,
        onStart: (start) => {
          Object.assign(sweep, start);
          this.#tell("sweep");
        },
        onResult: (result) => {
          sweep.done.set(result.version, result);
          this.#tell("result", result);
        },
      }));
      sweep.repository = await repository;
      await this.#makeCard();
    } catch (error) {
      sweep.error = stop.signal.aborted ? "Stopped. Nothing was decided." : error.message;
      throw new Error(sweep.error);
    } finally {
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
      sweep.bug.title = title.trim();
      await this.#makeCard();
      this.#tell("sweep");
    }
    return sweep;
  }

  /** Draft an issue for the last sweep. Nothing is opened. */
  draftIssue({ title } = {}) {
    if (!this.sweep?.card) throw new Error("There is no bug to report yet. Sweep the releases with a test that fails in at least one of them.");
    return draftIssue({ ...this.sweep, title });
  }

  /** Open GitHub's own form with the draft in it. The visitor files it, or closes the tab. */
  openIssue(args = {}) {
    const draft = this.draftIssue(args);
    if (!this.#openTab(draft.url)) throw new Error("The browser blocked the new tab. Allow popups for this page and try again.");
    return draft;
  }

  /** What an agent sees when it looks at the page. */
  describe() {
    const { bug, sweep } = this;
    return {
      ...bug,
      running: Boolean(sweep?.running),
      lastSweep: sweep?.verdict ? { ...reportSweep(sweep), sameAsEditor: FIELDS.every((field) => field === "title" || (sweep.bug[field] ?? "") === (bug[field] ?? "")) } : null,
      card: sweep?.card ? { title: sweep.card.title, link: sweep.link } : null,
      examples: EXAMPLES.map(({ package: name, title }) => ({ package: name, title })),
    };
  }

  async #makeCard() {
    const { sweep } = this;
    Object.assign(sweep, await cardFrom(sweep));
  }

  /** Read the notes of the releases the verdict names. The verdict does not wait for them. */
  async #learnMore(sweep) {
    const { breaks, fixedIn } = sweep.verdict;
    const named = [...new Set([...breaks.slice(0, 2).flatMap((one) => [one.firstBad, one.fixedIn]), fixedIn])].filter(Boolean).slice(0, 3);
    if (!named.length) return;
    sweep.notes = named.map((version) => ({ version, loading: true }));
    this.#tell("sweep");
    const failed = (version) => ({ version, found: false, text: "", link: null, reason: "The release notes could not be read. Check your connection." });
    sweep.notes = await Promise.all(named.map((version) => this.#bench.readNotes({ package: sweep.bug.package, version }).catch(() => failed(version))));
    // The visitor may have started another sweep in the meantime.
    if (this.sweep === sweep) this.#tell("sweep");
  }

  #tell(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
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
