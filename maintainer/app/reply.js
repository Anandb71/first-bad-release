// An answer to the reporter in Markdown, ready to paste into an issue. Plain code writes it,
// and nothing sends it.

import { code } from "../../site/app/markdown.js";
import { REPORTER } from "../../site/app/sites.js";
import { tell } from "../../site/repro-card/verdict.js";

const NEW_CARD = `Please run the test again on ${REPORTER.home} and send me the new card.`;

/** What to ask of the reporter, by the reason for the decision. */
const ASK = {
  unreadable: `Please send the card's link or its file. ${REPORTER.home} makes both.`,
  "not-on-npm": "Which package on npm do you mean?",
  "shows-no-bug": "Could you send a test that fails in at least one release and passes in another?",
  "never-passed": "I will read the test myself. It helps if you can name a release where it still worked.",
  "broken-test": NEW_CARD,
  "cannot-run": "That is a limit of the tool and says nothing against your report. A small script that shows the bug would help me.",
  flaky: "Could you change the test so that it gives the same answer every time?",
  "does-not-reproduce": NEW_CARD,
  "answers-differ": NEW_CARD,
  "cannot-compare": "I will try it by hand.",
};

/** On GitHub a name like @scope/name would call the person called scope. As code it does not. */
const quiet = (text) => text.replace(/@[\w/.-]*\w/g, (name) => code(name));

/** What the card says and what the rerun came to, as a small table. */
function compare({ card, before, after, comparison: { differ } }) {
  const different = differ.slice(0, 8).map(({ version }) => version).join(", ") + (differ.length > 8 ? " and more" : "");
  return [
    `| ${code(card.package)} | |`,
    "| --- | --- |",
    `| The card says | ${tell(before.verdict).headline} |`,
    `| I see | ${tell(after.verdict).headline} |`,
    ...(different ? [`| Not the same here | ${different} |`] : []),
  ].join("\n");
}

/** Write the reply to a decision. replay is what Bench.replay() gave, or null when nothing was run. */
export function writeReply({ accepted, reason, headline, detail }, replay = null) {
  const parts = [`Thank you for the repro card. ${accepted ? "I ran it again, and the bug shows up here too." : `${replay ? "I ran it again and cannot accept it." : "I cannot accept it."} ${quiet(headline)}`}`];
  if (replay?.after.results.length) parts.push(compare(replay));
  else if (!replay) parts.push(quiet(detail));
  if (accepted && !replay.after.verdict.stillBad) parts.push("The newest release that ran gives the right answer, so an upgrade may be all you need.");
  if (ASK[reason]) parts.push(ASK[reason]);
  return parts.join("\n\n");
}
