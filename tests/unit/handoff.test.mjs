// How a card gets from First Bad Release to Can Reproduce, by a button and by the agents.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { registerActions as registerDeskActions } from "../../maintainer/bridge/bridge-actions.js";
import { Bench } from "../../site/app/bench.js";
import { askDesk } from "../../site/app/handoff.js";
import { Lab } from "../../site/app/lab.js";
import { ALREADY_DECIDED, cardAddress, DESK, REPORTER } from "../../site/app/sites.js";
import { readCard, unpackCard } from "../../site/repro-card/card.js";
import { parseHocon } from "../../site/runtime/hocon.js";
import { registerActions as registerPageActions, takenCard } from "../../site/site-actions.js";
import { nextStep } from "../../tools/mock-model.mjs";
import { follow, patch, pretendNpm, PretendRunner, pretendSweep, registered, value } from "./support.mjs";

const BUG = { package: "thing", title: "It says no", test: "return pkg.default();", expect: "true" };
const { card: CARD } = readCard({ format: "repro-card/1", title: "A card", package: "thing", test: "return 1;", expect: 1, made: "2026-12-27T10:00:00.000Z", answers: { "1.0.0": { value: 1 }, "1.0.1": { value: 2 } } });
const YES = { ok: true, accepted: true, reason: "holds-up", headline: "The bug shows up here too.", detail: "1.0.4 broke it.", next: "Look." };

const file = (name) => readFile(new URL(`../../${name}`, import.meta.url), "utf8");
const origin = (address) => new URL(address).origin;

/** A frame to the desk that answers like this, and writes down what happens to it. */
function pretendFrame({ connect = async () => {}, answer = async () => YES } = {}) {
  const log = [];
  const open = async () => ({
    connect: async () => { log.push("connect"); await connect(); },
    reviewCard: async (packed) => { log.push(packed); return answer(packed); },
    close: () => log.push("close"),
  });
  return { log, open };
}

test("hands over the whole card, and gives the decision with a link that opens it there", async () => {
  const { log, open } = pretendFrame();
  const { accepted, headline, detail, link } = await askDesk(CARD, { open });
  assert.deepEqual([accepted, headline, detail], [true, "The bug shows up here too.", "1.0.4 broke it."]);
  assert.deepEqual([log.length, log[0], log[2]], [3, "connect", "close"]);
  assert.deepEqual((await unpackCard(log[1])).card, CARD);
  assert.equal(link, cardAddress(DESK.home, log[1]));
});

test("says in plain words why the desk gave no decision, and always closes the frame", async () => {
  const away = pretendFrame({ connect: async () => { throw new Error("Timed out."); } });
  await assert.rejects(askDesk(CARD, away), /^Error: Can Reproduce could not be reached\. Your card is fine\./);
  const busy = pretendFrame({ answer: async () => ({ ok: false, reason: "Could not reach jsDelivr." }) });
  await assert.rejects(askDesk(CARD, busy), /^Error: Can Reproduce did not check the card\. Could not reach jsDelivr\.$/);
  for (const { log } of [away, busy]) assert.equal(log.at(-1), "close");

  // Text that does not compress makes a card that is too large for one message.
  const noise = Array.from({ length: 90000 }, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join("");
  const large = pretendFrame();
  await assert.rejects(askDesk({ ...CARD, answers: { "1.0.0": { value: noise }, "1.0.1": { value: 2 } } }, large), /too large to hand over\. Download it and open the file on Can Reproduce\./);
  assert.deepEqual(large.log, [], "no frame was opened");
});

test("closes the frame at once when nobody waits for the answer any more", async () => {
  const stop = new AbortController();
  let give;
  const asked = new Promise((resolve) => { give = resolve; });
  let end;
  const { log, open } = pretendFrame({ answer: () => new Promise((_, reject) => { end = reject; give(); }) });
  const asking = askDesk(CARD, { open, signal: stop.signal });
  await asked;
  stop.abort();
  assert.equal(log.at(-1), "close");
  end(new Error("The frame is gone."));
  await assert.rejects(asking, /The frame is gone\./);

  // Whoever leaves before the frame is open gets none to wait for.
  const early = pretendFrame();
  await assert.rejects(askDesk(CARD, { open: early.open, signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.deepEqual(early.log, ["close"]);
});

/** A lab whose desk is a promise the test settles. */
function newLab() {
  const asked = [];
  const desk = (card, { signal }) => new Promise((resolve, reject) => { asked.push({ card, signal, resolve, reject }); });
  const lab = new Lab({ bench: new Bench({ runner: new PretendRunner((version) => value(patch(version) < 4)) }), desk });
  const seen = [];
  lab.addEventListener("sweep", () => seen.push(lab.sweep?.desk));
  return { lab, asked, seen };
}

test("the page follows a card to the desk and back", async () => {
  pretendNpm();
  const { lab, asked, seen } = newLab();
  await assert.rejects(lab.takeToDesk(), /no card to hand over yet/);
  await lab.run(BUG);
  seen.length = 0;
  const first = lab.takeToDesk();
  await lab.takeToDesk();
  assert.deepEqual([asked.length, asked[0].card, seen], [1, lab.sweep.card, [{ asking: true }]], "one question at a time");
  asked[0].resolve(YES);
  await first;
  assert.equal(lab.sweep.desk, YES);
  const second = lab.takeToDesk();
  asked[1].reject(new Error("Can Reproduce could not be reached."));
  await second;
  assert.deepEqual(lab.sweep.desk, { error: "Can Reproduce could not be reached." });
});

test("an answer about a card that has left the page does not show on the next one", async () => {
  pretendNpm();
  const { lab, asked } = newLab();
  await lab.run(BUG);
  const asking = lab.takeToDesk();
  await lab.run({ ...BUG, title: "Another" });
  assert.equal(asked[0].signal.aborted, true);
  asked[0].resolve(YES);
  await asking;
  assert.equal(lab.sweep.desk, null);
});

const page = registered(registerPageActions, "first_bad_release");
const desk = registered(registerDeskActions, "can_reproduce");

test("the agents hand over the same card, and no model gets to see or change it", async () => {
  const before = await page.receipt("take_card");
  assert.deepEqual([before.result.ok, before.slyData, takenCard()], [false, undefined, null], "there is no card yet");
  assert.match(before.result.reason, /There is no card on the page yet/);
  const stop = pretendSweep();
  try {
    await page.run("sweep_releases", BUG);
    const { result, slyData } = await page.receipt("take_card");
    assert.deepEqual(result, { ok: true, package: "thing", desk: { name: "Can Reproduce", link: DESK.home } });
    assert.deepEqual(Object.keys(slyData), ["repro_card"]);
    assert.equal(takenCard().title, "It says no");
    assert.deepEqual((await unpackCard(slyData.repro_card)).card, takenCard());

    const decision = await desk.receipt("review_card", {}, { slyData });
    assert.equal(decision.result.accepted, true);
    assert.match(decision.slyData.desk_decision, /^Can Reproduce accepts this card\./);
  } finally {
    stop();
  }
});

const reporterNetwork = parseHocon(await file("site/first_bad_release.hocon"));
const deskNetwork = parseHocon(await file("maintainer/can_reproduce.hocon"));
const partnersOf = (agent) => agent.tools.filter((tool) => tool.startsWith("https:"));

test("a card can only go to Can Reproduce, and only the decision comes back", () => {
  const handsOut = reporterNetwork.tools.filter((agent) => agent.allow?.to_downstream);
  assert.deepEqual(handsOut.map((agent) => agent.name), ["card_courier"]);
  const [courier] = handsOut;
  assert.deepEqual(partnersOf(courier), [`${DESK.home}can_reproduce`]);
  assert.deepEqual(courier.allow, { to_downstream: { sly_data: ["repro_card"] }, from_downstream: { sly_data: ["desk_decision"] } });
  const front = reporterNetwork.tools[0];
  assert.deepEqual(front.allow, { to_upstream: { sly_data: ["desk_decision"] } });
  assert.ok(front.tools.includes("card_courier") && !front.tools.includes("website_take_card") && !partnersOf(front).includes(`${DESK.home}can_reproduce`));
  // The desk gives its decision to whoever asked, and no card to anyone.
  assert.deepEqual(deskNetwork.tools.map((agent) => agent.allow), [{ to_upstream: { sly_data: ["desk_decision"] } }, undefined]);
});

test("both sites name the same addresses everywhere, and only call the ones on their lists", async () => {
  const manifests = { site: JSON.parse(await file("site/agent-manifest.json")), maintainer: JSON.parse(await file("maintainer/agent-manifest.json")) };
  const partners = (network) => network.tools.flatMap(partnersOf);
  assert.deepEqual(partners(reporterNetwork).sort(), [`${ALREADY_DECIDED.home}already_decided`, `${DESK.home}can_reproduce`].sort());
  assert.deepEqual(partners(deskNetwork), [`${REPORTER.home}first_bad_release`]);
  for (const [manifest, network] of [[manifests.site, reporterNetwork], [manifests.maintainer, deskNetwork]]) {
    assert.equal(manifest.peer_policy.mode, "closed");
    assert.deepEqual([...manifest.allowed_peers].sort(), partners(network).map(origin).sort());
    assert.deepEqual(Object.keys(network.link_labels).sort(), partners(network).sort());
    for (const peer of manifest.allowed_peers) assert.match(peer, /^https:\/\/[a-z0-9.-]+$/, "a whole origin, and no wildcard");
  }
  assert.notEqual(origin(REPORTER.home), origin(DESK.home), "each site has an origin of its own");
  // Links to the two sites in the pages lead where the agents go.
  for (const name of ["site/index.html", "site/card.html", "maintainer/index.html", "README.md", "maintainer/README.md"]) {
    for (const [address] of (await file(name)).matchAll(/https:\/\/(?:[a-z0-9-]+\.vercel\.app|anandb71\.github\.io)[^\s"'<>)`]*/g)) {
      assert.ok(address.startsWith(DESK.home) || address.startsWith(REPORTER.home), `${address} in ${name}`);
    }
  }
});

test("each page runs scripts from its own site only, and lets a partner's partner answer in a frame", async () => {
  const policyOf = async (name) => Object.fromEntries(/http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(await file(name))[1].split("; ").map((rule) => {
    const [what, ...from] = rule.split(" ");
    return [what, from.join(" ")];
  }));
  for (const name of ["site/index.html", "maintainer/index.html"]) {
    const policy = await policyOf(name);
    assert.deepEqual([policy["default-src"], policy["script-src"], policy["frame-src"], policy["object-src"], policy["base-uri"], policy["form-action"]], ["'none'", "'self'", "'self' https:", "'none'", "'none'", "'none'"], name);
  }
  // The card page has no chat, so it needs nobody else's frames.
  assert.equal((await policyOf("site/card.html"))["frame-src"], "'self'");
});

test("the scripted courier takes the card first, asks once and passes the answer on", () => {
  const taken = { package: "thing", desk: { name: "Can Reproduce", link: DESK.home } };
  assert.deepEqual(follow(nextStep, "Would they accept the card on the page?", { website_take_card: taken, can_reproduce: "Accepted. The bug shows up here too." }), {
    steps: ["website_take_card", ["can_reproduce", { request: "Check the card about thing that comes with this request." }]],
    text: `Can Reproduce answered: Accepted. The bug shows up here too.\n\n${DESK.home}`,
  });
  assert.deepEqual(follow(nextStep, "Would they accept it?", { website_take_card: { ok: false, reason: "There is no card on the page yet." }, can_reproduce: "Accepted." }), {
    steps: ["website_take_card"], text: "There is no card on the page yet.",
  });
});
