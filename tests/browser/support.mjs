// What the browser tests share: how to run them, a gate to the web, somebody else's site, and
// ways to read a page the way a visitor does.
//
// The tests need Chrome and the internet: the packages come from jsDelivr and the release
// notes from GitHub. Every visitor sits behind a gate that lets nothing else through, so these
// tests cannot open an issue or reach somebody else's site, and a leak from the sandbox would
// show. A picture of every page of a failed test goes to tests/browser/output.
//
// npm run test:browser takes two files at a time. A Chrome with a few pages open needs some
// 450 threads. Where a computer allows no more of them, Chrome does not fail: it stalls.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ALREADY_DECIDED, DESK, REPORTER } from "../../site/app/sites.js";
import { assemble } from "../../tools/assemble.mjs";
import { Chrome } from "../../tools/chrome.mjs";
import { MODEL, serveModel } from "../../tools/mock-model.mjs";
import { findFile, serve, serveBoth, SITE, typeOf } from "../../tools/serve.mjs";

/** The only places the sites need without a key, apart from themselves. */
export const WEB = ["cdn.jsdelivr.net", "data.jsdelivr.com", "api.github.com"];

/**
 * GitHub answers 60 questions an hour from one address. After that the page looks for a
 * changelog in the repository. The packages in these tests have none, and the page says so.
 */
const GITHUB_BUSY = /status of (?:403|429).* https:\/\/api\.github\.com\//;
const NO_CHANGELOG = /status of 404.* https:\/\/cdn\.jsdelivr\.net\/gh\/\S+\/CHANGELOG\.md$/;

/**
 * Get ready for the tests in one file: a Chrome of its own, the scripted model and a site to
 * visit. start(chrome) starts that site and gives {url, close}, and hosts if Chrome answers
 * the addresses of some hosts from here.
 *
 * Gives {check, site, model, output}. The addresses of the site and the model are known once
 * the first test runs. output is a folder for files.
 *
 * check(name, work) is one test. In it, visit(address) opens a page as a new visitor: web
 * lists the hosts that visitor can reach, expect the console errors that belong to the test,
 * and beside is a page of the same visitor, to open another tab. In the end no page may show
 * any other error, or have asked for a host outside of WEB.
 */
export function browserTests(name, start) {
  const output = fileURLToPath(new URL(`./output/${name}/`, import.meta.url));
  const site = {};
  const model = {};
  let chrome;
  /** The hosts this Chrome asks for by itself, on a page with nothing on it. */
  let habits;

  before(async () => {
    await rm(output, { recursive: true, force: true });
    await mkdir(output, { recursive: true });
    chrome = await Chrome.start();
    await Promise.all([start(chrome).then((started) => Object.assign(site, started)), serveModel().then((started) => Object.assign(model, started))]);
    console.log(`# ${await chrome.version()}`);
    habits = watchAnEmptyPage();
  });
  after(() => Promise.all([chrome?.close(), site.close?.(), model.close?.()]));

  async function watchAnEmptyPage() {
    const gate = await openGate([]);
    const page = await chrome.open(new URL("favicon.svg", site.url).href, { proxy: gate.url });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await page.close();
    await gate.close();
    return gate.asked;
  }

  /** The runtime asks any model provider for this file, and the scripted one has none. */
  const asksModel = (error) => error.endsWith(`${new URL(model.url).origin}/agent-manifest.json`);

  const check = (title, work) => it(title, async (t) => {
    const visits = [];
    const visit = async (address = "", { web = WEB, expect = [], beside, ...screen } = {}) => {
      const gate = visits.find(({ page }) => page === beside)?.gate ?? await openGate(web);
      const one = { gate, expect, page: null };
      visits.push(one);
      one.page = await chrome.open(new URL(address, site.url).href, { proxy: gate.url, beside, ...screen });
      return Object.assign(one.page, { asked: gate.asked });
    };
    try {
      await work(visit, t);
      // Chrome connects to some hosts ahead of the request that is then answered from here. The
      // gate refuses that, as it does everything outside of WEB.
      const usual = [...WEB, ...await habits, ...site.hosts ?? []];
      for (const { page, gate, expect } of visits) {
        const known = page.errors.some((error) => GITHUB_BUSY.test(error)) ? [GITHUB_BUSY, NO_CHANGELOG, ...expect] : expect;
        assert.deepEqual(page.errors.filter((error) => !asksModel(error) && !known.some((one) => one.test(error))), [], "errors in the console");
        assert.deepEqual([...gate.asked].filter((host) => !usual.includes(host)), [], "hosts that should not be asked");
      }
    } catch (error) {
      const file = `${output}${title.replace(/\W+/g, "-").slice(0, 60)}`;
      await Promise.all(visits.map(({ page }, index) => page?.screenshot(`${file}-${index + 1}.png`, { full: true }).catch(() => {})));
      throw error;
    } finally {
      await Promise.all(visits.map(async ({ page, gate }) => {
        await page?.close();
        await gate.close();
      }));
    }
  });
  return { check, site, model, output };
}

/**
 * A gate between one visitor and the web. It lets through the hosts it is given, and writes
 * down every host the browser asks for, from any page, frame or worker.
 */
export async function openGate(hosts) {
  const asked = new Set();
  const sockets = new Set();
  const keep = (socket) => {
    sockets.add(socket);
    return socket.on("error", () => socket.destroy()).on("close", () => sockets.delete(socket));
  };
  const server = createServer((request, response) => {
    asked.add(new URL(request.url, "http://unknown").hostname);
    response.writeHead(403).end();
  });
  server.on("connect", (request, client) => {
    const host = request.url.replace(/:443$/, "");
    asked.add(host);
    keep(client);
    if (!hosts.includes(host)) {
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const web = keep(net.connect(443, host, () => client.write("HTTP/1.1 200 Connected\r\n\r\n")));
    client.pipe(web).pipe(client);
    client.on("close", () => web.destroy());
    web.on("close", () => client.destroy());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    asked,
    close: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
      for (const socket of sockets) socket.destroy();
    }),
  };
}

/** Do something with a new folder, and give what it started. The folder goes when that is closed. */
async function inNewFolder(name, start) {
  const root = await mkdtemp(path.join(os.tmpdir(), `${name}-`));
  const started = await start(root);
  return {
    ...started,
    root,
    close: async () => {
      await started.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** Serve Can Reproduce the way it ships. */
export const serveDesk = () => inNewFolder("can-reproduce", async (folder) => serve({ root: await assemble(folder), host: "localhost" }));

/** Serve both sites, each on an origin of its own. Gives {url, desk, closeDesk}, with url for First Bad Release. */
export const serveTogether = () => inNewFolder("can-reproduce", async (folder) => {
  const { reporter, desk, close } = await serveBoth({ folder });
  return { url: reporter.url, desk: desk.url, closeDesk: desk.close, close };
});

/**
 * Have this Chrome find the sites at their live addresses, with the files from here. Nothing is
 * asked of the live ones. Gives {url, desk}, with url for First Bad Release.
 *
 * Can Reproduce gets the headers that maintainer/vercel.json sets. Next to First Bad Release
 * is another project on the same origin. Already Decided and its partner LicenseLedger are
 * stand-ins: the second one is Can Reproduce under that address.
 */
export const serveLive = (chrome) => inNewFolder("live-addresses", async (root) => {
  const [desk, neighbour, decided] = ["desk", "neighbour", "decided"].map((name) => path.join(root, name));
  const ledger = "https://kevin9327.github.io/license-ledger/";
  await Promise.all([neighbour, decided].map((folder) => mkdir(folder)));
  const [, , , { headers }] = await Promise.all([
    assemble(desk),
    writeFile(path.join(neighbour, "index.html"), "<!doctype html><title>Another project</title><link rel=\"icon\" href=\"data:,\">"),
    writeOtherSite(decided, "already_decided", { address: `${ledger}can_reproduce`, label: "LicenseLedger" }),
    readFile(new URL("../../maintainer/vercel.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  const places = [[REPORTER.home, SITE], [new URL("../another-project/", REPORTER.home).href, neighbour], [DESK.home, desk], [ALREADY_DECIDED.home, decided], [ledger, desk]];
  await chrome.answer(places.map(([home]) => `${home}*`), async (url) => {
    const [home, folder] = places.find(([start]) => url.startsWith(start));
    const file = await findFile(folder, `/${url.slice(home.length)}`);
    if (!file) return { status: 404 };
    const rules = home === DESK.home ? headers.filter(({ source }) => new RegExp(`^${source}$`).test(new URL(url).pathname)).flatMap((rule) => rule.headers) : [];
    return {
      headers: { "Access-Control-Allow-Origin": "*", "Content-Type": typeOf(file.path), ...Object.fromEntries(rules.map(({ key, value }) => [key, value])) },
      body: await readFile(file.path),
    };
  });
  return { url: REPORTER.home, desk: DESK.home, hosts: places.map(([home]) => new URL(home).hostname), close: async () => {} };
});

/**
 * Write a small site by someone else to a folder. Its agent called name asks one partner.
 * partner is {address, label}: the address of its network and what to call it.
 */
async function writeOtherSite(root, name, partner) {
  const { networks, actions, theme, ...manifest } = JSON.parse(await readFile(path.join(SITE, "agent-manifest.json"), "utf8"));
  const files = {
    "agent-manifest.json": {
      ...manifest,
      brand: "Another site",
      networks: [{ name, front_man: "helper", hocon: `./${name}.network.json`, description: "Helps developers." }],
      allowed_peers: [new URL(partner.address).origin],
      linking: { protocol: "nsdeploy-link/v1", exports: [], imports: [] },
    },
    "links.json": { version: 1, networks: {} },
    [`${name}.network.json`]: {
      llm_config: { model_name: "any" },
      link_labels: { [partner.address]: partner.label },
      tools: [{
        name: "helper",
        function: { description: "Helps developers.", parameters: { type: "object", properties: { request: { type: "string", description: "What they need." } }, required: ["request"] } },
        instructions: `You help developers. Pass what they want to know on to ${partner.label}.`,
        tools: [partner.address],
      }],
    },
    "index.html": `<!doctype html><html lang="en"><meta charset="utf-8"><title>Another site</title><link rel="icon" href="data:,">
      <div id="agent-app"></div>
      <script type="module">
        import { boot } from "./runtime/index.js";
        const originUrl = new URL("./", location.href).href;
        await boot("#agent-app", { originUrl, sandboxWorkerUrl: originUrl + "runtime/sandbox-worker.js" });
      </script></html>`,
  };
  await symlink(path.join(SITE, "runtime"), path.join(root, "runtime"), "junction");
  await Promise.all(Object.entries(files).map(([file, content]) => writeFile(path.join(root, file), typeof content === "string" ? content : JSON.stringify(content))));
}

/** Serve such a site on this computer, on an address of its own. */
export const serveOtherSite = (partner) => inNewFolder("other-site", async (root) => {
  await writeOtherSite(root, "helper", partner);
  return serve({ root });
});

export const text = (page, selector) => page.evaluate((query) => document.querySelector(query).textContent.trim(), selector);

/** Wait until the sweep on the page is over, and give the status of its verdict. */
export const settled = (page) => page.waitFor("the sweep to end", () => {
  const { status } = document.querySelector("#result").dataset;
  return !["idle", "running"].includes(status) && status;
});

/** Wait until the page says why a sweep did not run, and give its words. */
export const refused = (page) => page.waitFor("the reason", () => document.querySelector("#stop").hidden && document.querySelector("#refusal").textContent);

/** What the editor holds, by field. */
export const editor = (page) => page.evaluate(() => Object.fromEntries(new FormData(document.querySelector("#bug-form"))));

/** Wait until the release notes were looked up, and give what the page says about them. */
export const notesOf = (page) => page.waitFor("the release notes", () => {
  const notes = document.querySelector("#notes-list").textContent;
  return !notes.includes("Reading the notes.") && notes;
});

/** The release strip as a visitor sees it: each release, its state, its flag and its colour. */
export const strip = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#strip li[data-version]")].map((cell) => {
  const [red, green] = getComputedStyle(cell.querySelector("button")).borderTopColor.match(/\d+/g).map(Number);
  const colour = red > green + 80 ? "red" : green > red + 80 ? "green" : "neither";
  return [cell.dataset.version, { state: cell.dataset.state, flag: cell.dataset.flag ?? "", colour }];
})));

/** Wait until Can Reproduce is done with the card on its desk: accepted, refused or error. */
export const decided = (page) => page.waitFor("the desk to decide", () => {
  const { state } = document.querySelector("#desk").dataset;
  return ["accepted", "refused", "error"].includes(state) && state;
}, { timeout: 45000 });

/** The two lanes as a visitor sees them: for each release what the card says, what happened here, and whether the tile is apart. */
export const lanes = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#lanes li[data-version]")].map((tile) => {
  const [said, here] = [".said", ".here"].map((half) => {
    const { dataset: { state } } = tile.querySelector(half);
    const [red, green] = getComputedStyle(tile.querySelector(half)).backgroundColor.match(/\d+/g).map(Number);
    const looks = red > green ? "fail" : green > red ? "pass" : "neither";
    return ["pass", "fail"].includes(state) && looks !== state ? `${state} in the wrong colour` : state;
  });
  return [tile.dataset.version, `${said}, ${here}${"apart" in tile.dataset ? ", apart" : ""}`];
})));

/** Type a bug into the editor. Fields that are left out are emptied. */
export async function fillIn(page, { title = "", package: name = "", test = "", expect = "", from = "", to = "" }) {
  await page.evaluate(() => { document.querySelector("#bug-range").open = true; });
  const fields = { title, package: name, test, expect, from, to };
  for (const [field, content] of Object.entries(fields)) await page.fill(`#bug-${field}`, content);
}

/** Connect the scripted model by hand, the way the README says to. */
export async function connect(page, model, key = "local") {
  // Chrome asks before a page from the web may reach this computer, where the script listens.
  await page.allow("loopback-network");
  await page.waitFor("the settings of the chat", () => document.querySelector("#ns-key"));
  await page.evaluate(() => { document.querySelector(".ns-settings-advanced").open = true; });
  await page.fill("#ns-key", key);
  await page.fill("#ns-router", model.url);
  await page.fill("#ns-model", MODEL);
  await page.click("#ns-apply");
  await connected(page);
}

/** Wait until the chat has a model to talk to. */
export const connected = (page) => page.waitFor("the chat with its model", () => document.querySelector(".ns-llmbadge") && !document.querySelector(".ns-llmbadge.error"));

/**
 * Answer the chat's question about contacting a partner site: allow or decline. Gives what the
 * question said.
 */
export async function consent(page, partner, answer = "allow") {
  await page.waitFor(`the question about ${partner}`, (name) => document.querySelector(".ns-consent-actions")?.closest(".ns-consent").textContent.includes(`Contact ${name} on your behalf?`), { args: [partner], timeout: 60000 });
  const said = await page.evaluate(() => document.querySelector(".ns-consent-actions").closest(".ns-consent").textContent);
  await page.click(`.ns-consent-actions [data-d="${answer}"]`);
  return said;
}

/** What the chat last told the visitor in private, which no model gets to see or change. */
export const privateNote = (page) => page.evaluate(() => [...document.querySelectorAll("#ns-msgs .ns-private-note")].at(-1)?.textContent ?? "");

/** Say something in the chat and give the answer. meanwhile() handles what comes up on the way. */
export async function ask(page, message, meanwhile) {
  const before = await page.evaluate(() => document.querySelectorAll("#ns-msgs .ns-msg").length);
  await page.fill("#ns-input", message);
  await page.click("#ns-send");
  await meanwhile?.();
  await page.waitFor(`an answer to "${message}"`, (count) => document.querySelectorAll("#ns-msgs .ns-msg").length >= count + 2
    && document.querySelector(".ns-inputbar").dataset.turnActive === "false" && !document.querySelector(".ns-turn-status"), { args: [before], timeout: 60000 });
  return page.evaluate(() => [...document.querySelectorAll("#ns-msgs .ns-msg.bot:not(.ns-private-note)")].at(-1).textContent.trim());
}

/** The screen widths, in pixels, at which something sticks out of the page sideways. */
export async function tooNarrow(page, widths = [320, 390, 768, 1280]) {
  const bad = [];
  for (const width of widths) {
    await page.resize({ width });
    const sticksOut = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    if (sticksOut) bad.push(width);
  }
  return bad;
}
