// The state of the page: the card on the desk, the check of it and the decision.
//
// The page's own buttons and the site's agents both go through these methods, so whatever
// an agent does here happens in front of the visitor.

import { Bench, openCard } from "../../site/app/bench.js";
import { cardAddress, REPORTER } from "../../site/app/sites.js";
import { LONGEST_LINK, packCard } from "../../site/repro-card/card.js";
import { tell } from "../../site/repro-card/verdict.js";
import { checkCard } from "./check-card.js";
import { tellPolicy } from "./policy.js";
import { sampleCalled, SAMPLES } from "./samples.js";

/** Where this desk is. It goes by its own files, so a desk of somebody else's links to itself. */
const HERE = new URL("../", import.meta.url);

/**
 * Events:
 *   card    another card lies on the desk, or none
 *   check   a check started, ended or was stopped, or it knows which releases it runs
 *   result  one release finished; detail is its result
 */
export class Desk extends EventTarget {
  #bench;
  #stop = null;
  /** Counts what was put on the desk, so a slow card cannot land on top of a later one. */
  #turn = 0;

  /** The card on the desk: {card, results, verdict, packed, sample}, or null. sample is its id if it is one. */
  read = null;
  /** The last check of that card: {running, versions, done, decision, replay, error}, or null. */
  check = null;

  constructor({ bench = new Bench() } = {}) {
    super();
    this.#bench = bench;
  }

  get running() {
    return Boolean(this.check?.running);
  }

  /**
   * Put a card on the desk: its link, or what is in its file. Nothing in it runs. When it is
   * no card, this throws the reason and the desk stays as it was. Gives false when another
   * card came while this one was being read, since the last one counts.
   */
  async put(input, { sample = "" } = {}) {
    const turn = ++this.#turn;
    const read = await openCard(input);
    const packed = await packCard(read.card);
    if (turn !== this.#turn) return false;
    this.stop();
    this.read = { ...read, packed, sample };
    this.check = null;
    this.#tell("card");
    return true;
  }

  /** Put one of the sample cards on the desk. */
  putSample(id) {
    return this.put(JSON.stringify(sampleCalled(id).card), { sample: id });
  }

  /** Take the card off the desk. */
  clear() {
    this.#turn += 1;
    this.stop();
    this.read = null;
    this.check = null;
    this.#tell("card");
  }

  /** Run the card on the desk again and decide. Gives the finished check, or throws the reason it did not finish. */
  async run() {
    const { read } = this;
    if (!read) throw new Error("There is no card on the desk yet.");
    if (this.running) throw new Error("This card is being checked already. Wait for it, or stop it first.");
    const { signal } = this.#stop = new AbortController();
    const check = this.check = { running: true, versions: [], done: new Map(), decision: null, replay: null, error: "" };
    // Another card may lie on the desk by then, and it has its own say.
    const news = (type, detail) => {
      if (this.check === check) this.#tell(type, detail);
    };
    news("check");
    try {
      Object.assign(check, await checkCard(this.#bench, read, {
        signal,
        onStart: ({ versions }) => {
          check.versions = versions;
          news("check");
        },
        onResult: (result) => {
          check.done.set(result.version, result);
          news("result", result);
        },
      }));
      return check;
    } catch (error) {
      check.error = signal.aborted ? "Stopped. Nothing was decided." : error.message;
      throw new Error(check.error);
    } finally {
      check.running = false;
      news("check");
    }
  }

  stop() {
    this.#stop?.abort();
  }

  /** The address that opens the card on this page. A card that is too long for a link has none. */
  get link() {
    const link = this.read && cardAddress(HERE, this.read.packed);
    return link?.length > LONGEST_LINK ? null : link;
  }

  /** The address that opens the card on the reporter's site. */
  get reporterLink() {
    return this.read && cardAddress(new URL("card.html", REPORTER.home), this.read.packed);
  }

  /**
   * What an agent sees when it looks at the page. The title and the test of a card are text by
   * a stranger, so they are left out. The agent that reads tests gets them.
   */
  describe() {
    const { read, check, running } = this;
    return {
      policy: tellPolicy(),
      card: read && { package: read.card.package, theCardSays: tell(read.verdict).headline, releases: read.results.length, ...(read.sample ? { sample: read.sample } : {}) },
      checking: running,
      decision: check?.decision ?? null,
      ...(check?.error ? { notChecked: check.error } : {}),
      samples: SAMPLES.map(({ id, about }) => ({ sample: id, about })),
    };
  }

  #tell(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}

/** The one desk on the page. */
export const desk = new Desk();
