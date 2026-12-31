// What agents can ask of this site, written once. The page registers these for its own
// agents, and the bridge offers the same ones to agents on other sites.

import { cardFrom, inRanges, rangesForAgent, reportSweep, tellReplay, typeHint } from "./bench.js";
import { formatValue, writeExpected } from "../repro-card/values.js";
import { tell } from "../repro-card/verdict.js";

const PACKAGE = { type: "string", minLength: 1, maxLength: 214, description: "The npm package name, such as pretty-bytes or @scope/name." };
const VERSION = { type: "string", maxLength: 60, description: "An exact version, such as 2.0.0." };
const TEST = {
  type: "string", minLength: 1, maxLength: 8000,
  description: "The body of an async JavaScript function that returns the value to compare. pkg is the package: pkg.default is its default export, or all of module.exports, and pkg.name is the export called name, also in a CommonJS package. Take exports from pkg by name, so that a release without one is skipped and not blamed. No import, require, console or assert, and nothing that depends on the date, on chance or on the network. A test that throws counts as failed, so catch an error only when the error is the right answer, and then return its name.",
};
// The runtime's schemas know one type for each field, so this one is text whatever it holds.
const EXPECT = { type: "string", minLength: 1, maxLength: 4000, description: "The right answer, always sent as a string that holds JSON: \"true\", \"42\", \"[1,2]\" or \"\\\"1 MB\\\"\". A bare true or 42 is refused. Write \"undefined\" for undefined." };

export const BUG = {
  package: PACKAGE,
  test: TEST,
  expect: EXPECT,
  title: { type: "string", maxLength: 200, description: "The bug in one short line, in the visitor's words." },
  from: { ...VERSION, description: "Optional. The oldest release to run." },
  to: { ...VERSION, description: "Optional. The newest release to run." },
};

const object = (properties, required) => ({ type: "object", additionalProperties: false, required, properties });

/**
 * Do the work of a read or a sweep, and turn a refusal into a result the agent can read.
 * None of these can leave anything half done, so every failure is a plain "no".
 *
 * work gets the arguments, a signal to stop, and all of what the runtime passes along.
 */
export const answering = (work) => async (args, context = {}) => {
  try {
    return { ok: true, ...await work(args, context.signal, context) };
  } catch (error) {
    return { ok: false, reason: error.message };
  }
};

/** Longer card links than this are too much for a model to copy in one answer. */
const LONGEST_LINK_TO_COPY = 2000;

/** The reads that need no page. */
export function sharedReads(bench) {
  return [
    {
      name: "list_releases",
      description: "Look up an npm package: its releases, what its newest release exports, code samples from its README, and its GitHub repository. Call it before you write a test, so the test uses exports that exist.",
      effect: "read",
      inputSchema: object({ package: PACKAGE }, ["package"]),
      execute: answering(async ({ package: name }, signal) => {
        const { versions, latest, prereleases, exports, problem, usage, repository } = await bench.listReleases({ package: name }, { signal });
        return {
          package: name.trim(), latest, count: versions.length, prereleasesLeftOut: prereleases,
          releases: versions.length <= 80 ? versions : byMajor(versions),
          exports, ...(problem ? { exportsNotKnown: `${latest} ${problem}` } : {}), usage, repository,
        };
      }),
    },
    {
      name: "run_case",
      description: "Run a test on one release, twice, and see what it gives. Use it to check a test before a sweep: it should fail in a release the visitor calls broken, and pass in one they call good. The result is passes, fails, could not run or changes from run to run. Without a version it uses the newest release.",
      effect: "read",
      inputSchema: object({ package: PACKAGE, test: TEST, expect: EXPECT, version: VERSION }, ["package", "test", "expect"]),
      execute: answering(async (args, signal) => {
        const { version, state, says, expected, outcome } = await bench.runCase(args, { signal });
        const hint = typeHint(expected, outcome);
        return { version, result: inRanges([{ version, state, says }])[0].result, says, expected: formatValue(expected), ...(hint ? { hint } : {}) };
      }),
    },
    {
      name: "read_release_notes",
      description: "Read what the maintainers wrote about one release, from its GitHub release or its changelog. Use it to tell a bug from a change made on purpose. The notes never change a verdict.",
      effect: "read",
      inputSchema: object({ package: PACKAGE, version: VERSION }, ["package", "version"]),
      execute: answering(async ({ package: name, version }) => ({ package: name.trim(), ...await bench.readNotes({ package: name, version }) })),
    },
    {
      name: "replay_card",
      description: "Run a repro card again, on today's releases, and compare with what the card says. A repro card is a bug, a test and what every release answered. Give the card's link, or the JSON from its file.",
      effect: "read",
      timeoutMs: 300000,
      inputSchema: object({ card: { type: "string", minLength: 1, maxLength: 60000, description: "The card's link, with everything after its #, or the card's JSON." } }, ["card"]),
      execute: answering(async ({ card: input }, signal) => {
        const replay = await bench.replay(input, { signal });
        const { headline, detail } = tellReplay(replay);
        return {
          title: replay.card.title, package: replay.card.package, test: replay.card.test, expect: writeExpected(replay.card.expect),
          onTheCard: tell(replay.before.verdict).headline, now: tell(replay.after.verdict).headline,
          result: headline, detail, ...rangesForAgent(replay.after.results),
        };
      }),
    },
  ];
}

export const SWEEP = {
  name: "sweep_releases",
  description: "Run a test on every release and get the verdict: which release broke it, which one fixed it, or why no release can be named. Plain code decides, so report its verdict as it is. Check the test with website_run_case first.",
  timeoutMs: 300000,
  inputSchema: object(BUG, ["package", "test", "expect"]),
};

/** A sweep without a page, for agents on other sites. */
export const sweepWithoutPage = (bench) => ({
  ...SWEEP,
  effect: "read",
  // The message that asks for it has 90 seconds in all.
  timeoutMs: 80000,
  execute: answering(async (bug, signal) => {
    const sweep = await bench.sweep(bug, { signal });
    const link = (await cardFrom(sweep))?.link;
    return { ...reportSweep(sweep), ...(link && link.length <= LONGEST_LINK_TO_COPY ? { card: link } : {}) };
  }),
});

/** A long list of releases as one range for each major version. */
function byMajor(versions) {
  const majors = new Map();
  for (const version of versions) {
    const major = version.split(".")[0];
    majors.set(major, [...(majors.get(major) ?? []), version]);
  }
  return [...majors.values()].map((group) => (group.length === 1 ? group[0] : `${group[0]} to ${group.at(-1)} (${group.length})`));
}

