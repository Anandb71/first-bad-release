// Both sites with the files as they ship, at the addresses they have live. This Chrome answers
// those addresses from the files here, so nothing is asked of the live sites.

import assert from "node:assert/strict";
import { describe } from "node:test";
import { ask, browserTests, connect, connected, consent, decided, lanes, serveLive, settled, text } from "./support.mjs";

const KEY = "a-key-only-for-this-test";

const { check, site, model } = browserTests("live-addresses", serveLive);

describe("the sites as they ship, at their live addresses", { concurrency: 3 }, () => {
  check("a card goes from one site to the other and opens there", async (visit) => {
    const page = await visit();
    await page.click('[data-example="hyphen"]');
    await settled(page);
    await page.click("#ask-desk");
    await page.click("dialog.review .buttons button:nth-child(1)");
    assert.equal(await page.waitFor("the answer", () => !["none", "asking"].includes(document.querySelector("#desk-answer").dataset.state) && document.querySelector("#desk-answer").dataset.state, { timeout: 45000 }), "accepted");
    const desk = await visit(await page.evaluate(() => document.querySelector("#desk-answer a").href));
    assert.match(await desk.evaluate(() => location.href), /^https:\/\/can-reproduce\.vercel\.app\/#card=/);
    await desk.click("#check");
    assert.equal(await decided(desk), "accepted");
    assert.equal((await lanes(desk))["2.0.0"], "fail, fail");
  });

  check("the agents of the two sites reach each other", async (visit) => {
    const page = await visit();
    await connect(page, model);
    assert.match(await ask(page, "Run the escape-string-regexp example, then have Can Reproduce check the card.", () => consent(page, "Can Reproduce")), /Can Reproduce answered: \*{0,2}Accepted\./);
    const desk = await visit(site.desk);
    await connect(desk, model);
    await ask(desk, "Check the sample card that holds up. What should I do with it?");
    assert.match(await ask(desk, "Was the change in the card on purpose? Ask First Bad Release what the release notes say.", () => consent(desk, "First Bad Release")), /^First Bad Release answered: (?:The notes for 2\.0\.0 say: |.*used up)/);
  });

  check("a partner's own partner can answer, with tools that run in a frame from its address", async (visit) => {
    const page = await visit();
    await connect(page, model);
    const answer = await ask(page, "Did the maintainers of escape-string-regexp say anything, or is this already decided?", async () => {
      await consent(page, "Already Decided");
      await consent(page, "LicenseLedger");
    });
    // The stand-in for LicenseLedger is Can Reproduce, and this is what its tool gave.
    assert.match(answer, /^Already Decided answered: Can Reproduce says: No card came with this request\./);
  });

  // Next to First Bad Release is another project of the same account. Can Reproduce has its
  // origin to itself, so there a plain file of its own stands in for a neighbour.
  for (const [name, home, beside] of [["First Bad Release", "url", "/another-project/"], ["Can Reproduce", "desk", "/LICENSE.txt"]]) {
    check(`${name} keeps a model key in the tab, where no other page can read it`, async (visit) => {
      const address = site[home];
      const page = await visit(address);
      await connect(page, model, KEY);
      // It is still there when the page loads again.
      await page.goto(address);
      await connected(page);

      const neighbour = await visit(new URL(beside, address).href, { beside: page, expect: [/favicon\.ico/] });
      const open = await neighbour.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
      assert.doesNotMatch(open, new RegExp(`byok|${KEY}`), "what a page next to it can read");

      const tab = await visit(address, { beside: page });
      await tab.waitFor("the chat to ask for a key", () => /needs a key first/.test(document.querySelector("#assistant-status").textContent));
    });
  }
});
