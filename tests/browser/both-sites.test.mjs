// First Bad Release and Can Reproduce with each other, in a real browser. They are on two
// origins of this computer, and nothing goes from one to the other before the visitor agrees.

import assert from "node:assert/strict";
import { describe } from "node:test";
import { ask, browserTests, connect, consent, decided, fillIn, lanes, privateNote, serveTogether, settled, text } from "./support.mjs";

const HYPHEN = "escape-string-regexp";
const TITLE = "An escaped hyphen breaks unicode patterns";
const ACCEPTS = "Can Reproduce accepts this card. The bug shows up here too. 2.0.0 broke it. 3.0.0 fixed it. All ";

const { check, site, model } = browserTests("both-sites", serveTogether);

/** What the page asked of the other site. */
const askedOf = (page, home) => page.requests.filter(({ url }) => url.startsWith(home));

/** Press the button that hands the card over, and answer the question that comes up. */
async function handOver(page, button) {
  await page.click("#ask-desk");
  const said = await page.waitFor("the question", () => document.querySelector("dialog.review[open]")?.innerText);
  await page.click(`dialog.review .buttons button:nth-child(${button === "yes" ? 1 : 2})`);
  await page.waitFor("the question to go", () => !document.querySelector("dialog.review[open]"));
  return said;
}

/** What Can Reproduce decided, as the reporter's page has it: accepted, refused or error. */
const answered = (page) => page.waitFor("Can Reproduce's answer", () => {
  const { state } = document.querySelector("#desk-answer").dataset;
  return ["accepted", "refused", "error"].includes(state) && state;
}, { timeout: 45000 });

describe("the two sites together, on two origins", { concurrency: 3 }, () => {
  check("a card is handed over by a button after a yes, and a no sends nothing", async (visit) => {
    const page = await visit();
    await page.click('[data-example="hyphen"]');
    await settled(page);
    const question = await handOver(page, "no");
    assert.match(question, /Can Reproduce/);
    assert.match(question, new RegExp(HYPHEN));
    assert.deepEqual([askedOf(page, site.desk), await text(page, "#desk-answer")], [[], ""]);

    await handOver(page, "yes");
    assert.equal(await answered(page), "accepted");
    assert.ok((await text(page, "#desk-answer")).startsWith(ACCEPTS));

    // Its link opens the card there. The decision does not come along: that page makes its own.
    const link = await page.evaluate(() => document.querySelector("#desk-answer a").href);
    assert.ok(link.startsWith(`${site.desk}#card=`), link.slice(0, 80));
    const desk = await visit(link);
    await desk.waitFor("the card", () => document.querySelector("#desk").dataset.state === "ready");
    assert.equal(await text(desk, "#card-title"), TITLE);
    await desk.click("#check");
    assert.equal(await decided(desk), "accepted");
    assert.equal((await lanes(desk))["2.0.0"], "fail, fail");
    assert.ok((await desk.evaluate(() => document.querySelector("#open-reporter").href)).startsWith(`${site.url}card.html#card=`), "and there is a way back");
  });

  check("a refusal comes back with its reason", async (visit) => {
    const page = await visit();
    await fillIn(page, { title: "Never worked", package: HYPHEN, test: "return pkg.default('a');", expect: "b", from: "3.0.0" });
    await page.click("#run");
    assert.equal(await settled(page), "every-release");
    await handOver(page, "yes");
    assert.equal(await answered(page), "refused");
    assert.match(await text(page, "#desk-answer"), /^Can Reproduce refuses this card\. Nothing on this card shows that the test can pass\. Every release on it fails\./);
    // Another run has nothing to do with that answer.
    await page.click('[data-example="hyphen"]');
    await settled(page);
    assert.equal(await text(page, "#desk-answer"), "");
  });

  check("when Can Reproduce cannot be reached, the page says so and the card is fine", async (visit) => {
    const sites = await serveTogether();
    try {
      await sites.closeDesk();
      const page = await visit(sites.url, { expect: [/ERR_CONNECTION_REFUSED/] });
      await page.click('[data-example="hyphen"]');
      await settled(page);
      await handOver(page, "yes");
      assert.equal(await answered(page), "error");
      assert.equal(await text(page, "#desk-answer"), "Can Reproduce could not be reached. Your card is fine. Try again later, or send its link.");
      assert.equal(await page.evaluate(() => document.querySelector("#ask-desk").disabled), false);
    } finally {
      await sites.close();
    }
  });

  check("the reporter's agent hands the card over after a yes", async (visit) => {
    const page = await visit();
    await connect(page, model);
    let question;
    const answer = await ask(page, "Run the escape-string-regexp example, then have Can Reproduce check the card.", async () => { question = await consent(page, "Can Reproduce"); });
    assert.match(question, /goes along/, "the question says what is sent");
    assert.ok(question.includes(`The card "${TITLE}"`), question);
    assert.match(answer, /2\.0\.0 broke it\. 3\.0\.0 fixed it\.[^]*Can Reproduce answered: \*{0,2}Accepted\. The bug shows up here too\./);
    // The decision also comes in the desk's own words, past every model.
    assert.ok((await privateNote(page)).startsWith(`Private to you. The assistant can't see this.Desk decision: ${ACCEPTS}`));
  });

  check("the reporter's agent sends nothing after a no", async (visit) => {
    const page = await visit();
    await connect(page, model);
    await page.click('[data-example="hyphen"]');
    await settled(page);
    const reached = () => askedOf(page, `${site.desk}bridge/`).length;
    const answer = await ask(page, "Would Can Reproduce take the card on the page?", () => consent(page, "Can Reproduce", "decline"));
    assert.match(answer, /^Can Reproduce answered: .*declined/i);
    assert.deepEqual([reached(), await privateNote(page)], [0, ""]);
  });

  check("the desk's agent asks First Bad Release what the release notes say", async (visit, t) => {
    const page = await visit(site.desk);
    await connect(page, model);
    await ask(page, "Check the sample card that holds up. What should I do with it?");
    let question;
    const answer = await ask(page, "Was the change in the card on purpose? Ask First Bad Release what the release notes say.", async () => { question = await consent(page, "First Bad Release"); });
    assert.match(question, new RegExp(`What do the release notes of ${HYPHEN} 2\\.0\\.0 say\\?`));
    if (/used up/.test(answer)) t.diagnostic("GitHub's hourly limit is used up, so the notes were not read.");
    else assert.match(answer, /^First Bad Release answered: The notes for 2\.0\.0 say: /);
    assert.ok(answer.includes(site.url), "with a link to it");
    assert.equal(await text(page, "#stamp"), "Accepted", "the card on the desk stays");
  });
});
