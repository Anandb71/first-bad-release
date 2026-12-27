// A GitHub issue, drafted from a card by plain code. No model writes any of it.
//
// Opening the draft only fills in GitHub's own form. Nothing is filed until the person
// presses the button there.

import { formatValue } from "../repro-card/values.js";
import { isLocalAddress, mainRanges } from "./bench.js";

/** GitHub refuses addresses much longer than this. */
const LONGEST_URL = 7500;
const MOST_ROWS = 12;

/** A row of backticks longer than any in a text, so the text cannot end the code around it. */
const fenceFor = (text, shortest) => "`".repeat(Math.max(shortest, ...Array.from(text.matchAll(/`+/g), ([row]) => row.length + 1)));

/** Text as code, where GitHub reads no markup and notifies nobody. */
function code(text) {
  const line = String(text).replace(/\s*\n\s*/g, " ");
  const shown = line.length > 200 ? `${line.slice(0, 200)}…` : line;
  const fence = fenceFor(shown, 1);
  // Markdown takes away one space on each side, so an answer that starts with one needs two.
  const edge = /^[ `]|[ `]$/.test(shown) ? " " : "";
  return `${fence}${edge}${shown}${edge}${fence}`;
}

/** The same in a table, where a bar starts the next cell unless a backslash stands before it. */
const cell = (text) => code(text).replace(/(\\*)\|/g, (bar, slashes) => (slashes.length % 2 ? bar : `${slashes}\\|`));

/** Every change the verdict speaks of, oldest first. A maintainer needs all of them. */
function tellChanges({ package: name }, { breaks, fixedIn, stillBad, newestRun }) {
  if (!breaks.length) return `The test below fails in every release of ${code(name)} that ran${fixedIn ? ` before ${fixedIn}, which gives the right answer` : ""}.`;
  const changes = breaks.map(({ firstBad, fixedIn: fix }, index) => `It stops doing so${index ? " again" : ""} in ${firstBad}${fix ? `, and ${fix} gives the right answer again` : ""}.`);
  const last = stillBad && newestRun !== breaks.at(-1).firstBad ? ` ${newestRun}, the newest release that ran, still fails.` : "";
  return `The test below gives the right answer in ${code(name)} ${breaks[0].lastGood}. ${changes.join(" ")}${last}`;
}

/** What to think about before opening an issue, or "". */
function advise({ stillBad, newestRun }, latest) {
  if (latest && latest !== newestRun) return `${latest} is out and did not run here, so try that one before you open an issue.`;
  return stillBad ? "" : `${newestRun} gives the right answer, so upgrading may be all you need. An issue only helps if you need the fix in an older line.`;
}

/**
 * Draft an issue for a card.
 *
 * link is the card's address, or null. An address on this computer opens for nobody else,
 * so it is left out. latest is the newest release on npm. repositoryUnknown says that looking
 * for the repository failed, which is not the same as having none.
 *
 * Gives {repository, title, body, url, advice}. advice warns when an issue may be pointless.
 */
export function draftIssue({ card, results, verdict, repository, repositoryUnknown = false, link, latest = "", title = "" }) {
  if (!repository) {
    throw new Error(repositoryUnknown
      ? `I could not look up the GitHub repository of ${card.package}. Check your connection and run the test again.`
      : `${card.package} names no GitHub repository, so there is no place to open an issue. You can still save the card.`);
  }
  const heading = title.trim() || card.title;
  const { ranges, cut } = mainRanges(results, MOST_ROWS);
  const ran = results.filter((result) => result.state !== "not-run").length;
  const fence = fenceFor(card.test, 3);
  const text = [
    tellChanges(card, verdict),
    "",
    `${fence}js`,
    "// pkg is the package, imported from its browser build",
    card.test,
    fence,
    "",
    `Expected ${code(formatValue(card.expect))}.`,
    "",
    "| Release | Test | Answer |",
    "| --- | --- | --- |",
    ...ranges.map((range) => `| ${range.releases} | ${range.result} | ${cell(range.says)} |`),
    "",
    ...(cut ? [`Rows left out of this table: ${cut}.`, ""] : []),
    `${ran < results.length ? `${ran} of ${results.length} releases were tried. ` : ""}Each one that could run did so ${card.runs === 2 ? "twice" : `${card.runs} times`} in a browser worker, from the builds that jsDelivr makes.`,
  ].join("\n");
  const urlWith = (body) => {
    const url = new URL(`https://github.com/${repository.owner}/${repository.repo}/issues/new`);
    url.searchParams.set("title", heading);
    url.searchParams.set("body", body);
    return url.href;
  };
  // The link is worth having, but a long one may not fit into GitHub's address with the rest.
  const linked = link && !isLocalAddress(link) ? `${text}\n\n[Run this test again in your browser](${link})` : text;
  const body = urlWith(linked).length > LONGEST_URL ? text : linked;
  const url = urlWith(body);
  if (url.length > LONGEST_URL) throw new Error("This test is too long to put in a GitHub link. Save the card and attach the file to an issue instead.");
  return { repository: `${repository.owner}/${repository.repo}`, title: heading, body, url, advice: advise(verdict, latest) };
}
