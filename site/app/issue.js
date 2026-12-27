// A GitHub issue, drafted from a card by plain code. No model writes any of it.
//
// Opening the draft only fills in GitHub's own form. Nothing is filed until the person
// presses the button there.

import { formatValue } from "../repro-card/values.js";
import { inRanges } from "./bench.js";

/** GitHub refuses addresses much longer than this. */
const LONGEST_URL = 7500;

/** Text inside `code`, where GitHub reads no markup and notifies nobody. */
const code = (text) => `\`${String(text).replaceAll("`", "'").replaceAll("|", "\\|").replace(/\s+/g, " ").slice(0, 200)}\``;

/**
 * Draft an issue for a card.
 *
 * link is the card's address, or null. An address on this computer opens for nobody else,
 * so it is left out.
 *
 * Gives {repository, title, body, url, advice}. advice warns when an issue may be pointless.
 */
export function draftIssue({ card, results, verdict, repository, link, title = "" }) {
  if (!repository) throw new Error(`${card.package} names no GitHub repository, so there is no place to open an issue. You can still save the card.`);
  const { firstBad, lastGood, fixedIn, stillBad, newestRun } = verdict;
  const heading = title.trim() || card.title;
  const intro = firstBad
    ? `The test below gives the right answer in ${card.package} ${lastGood} and stops doing so in ${firstBad}.${fixedIn ? ` ${fixedIn} gives the right answer again.` : ""}`
    : `The test below fails in every release of ${card.package} that could run${fixedIn ? ` before ${fixedIn}` : ""}.`;
  const fence = card.test.includes("```") ? "````" : "```";
  const rows = inRanges(results).filter((range) => range.says).slice(0, 12).map((range) => `| ${range.releases} | ${range.result} | ${code(range.says)} |`);
  const body = [
    intro,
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
    ...rows,
    "",
    `Every release ran ${card.runs === 2 ? "twice" : `${card.runs} times`} in a browser worker, from the builds that jsDelivr makes.`,
    ...(link && !isLocal(link) ? ["", `[Run this test again in your browser](${link})`] : []),
  ].join("\n");
  const url = new URL(`https://github.com/${repository.owner}/${repository.repo}/issues/new`);
  url.searchParams.set("title", heading);
  url.searchParams.set("body", body);
  if (url.href.length > LONGEST_URL) throw new Error("This test is too long to put in a GitHub link. Save the card and attach the file to an issue instead.");
  return {
    repository: `${repository.owner}/${repository.repo}`,
    title: heading,
    body,
    url: url.href,
    advice: stillBad ? "" : `${newestRun} gives the right answer, so upgrading may be all you need. An issue only helps if you need the fix in an older line.`,
  };
}

function isLocal(address) {
  const { hostname, protocol } = new URL(address);
  return protocol === "file:" || /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\]|.*\.localhost)$/.test(hostname);
}
