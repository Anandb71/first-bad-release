// What the browser tests share: a gate to the web, somebody else's site, and ways to read
// the page the way a visitor does.

import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { MODEL } from "../../tools/mock-model.mjs";
import { serve, SITE } from "../../tools/serve.mjs";

/** The only places the site needs without a key, apart from itself. */
export const WEB = ["cdn.jsdelivr.net", "data.jsdelivr.com", "api.github.com"];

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

/** A small site by someone else, on an address of its own, whose agent may ask ours. */
export async function serveOtherSite(ours) {
  const root = await mkdtemp(path.join(os.tmpdir(), "other-site-"));
  const { networks: [network], actions, theme, ...manifest } = JSON.parse(await readFile(path.join(SITE, "agent-manifest.json"), "utf8"));
  const files = {
    "agent-manifest.json": {
      ...manifest,
      brand: "Another site",
      networks: [{ name: "helper", front_man: "helper", hocon: "./helper.network.json", description: "Helps developers." }],
      allowed_peers: [new URL(ours).origin],
      linking: { protocol: "nsdeploy-link/v1", exports: [], imports: [] },
    },
    "links.json": { version: 1, networks: {} },
    "helper.network.json": {
      llm_config: { model_name: "any" },
      link_labels: { [`${ours}${network.name}`]: "First Bad Release" },
      tools: [{
        name: "helper",
        function: { description: "Helps developers.", parameters: { type: "object", properties: { request: { type: "string", description: "What they need." } }, required: ["request"] } },
        instructions: "You help developers. Ask First Bad Release when they want to know which release broke something.",
        tools: [`${ours}${network.name}`],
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
  await Promise.all(Object.entries(files).map(([name, content]) => writeFile(path.join(root, name), typeof content === "string" ? content : JSON.stringify(content))));
  const server = await serve({ root });
  return {
    url: server.url,
    close: async () => {
      await server.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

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

/** Type a bug into the editor. Fields that are left out are emptied. */
export async function fillIn(page, { title = "", package: name = "", test = "", expect = "", from = "", to = "" }) {
  await page.evaluate(() => { document.querySelector("#bug-range").open = true; });
  const fields = { title, package: name, test, expect, from, to };
  for (const [field, content] of Object.entries(fields)) await page.fill(`#bug-${field}`, content);
}

/** Connect the scripted model by hand, the way the README says to. */
export async function connect(page, model) {
  await page.waitFor("the settings of the chat", () => document.querySelector("#ns-key"));
  await page.evaluate(() => { document.querySelector(".ns-settings-advanced").open = true; });
  await page.fill("#ns-key", "local");
  await page.fill("#ns-router", model.url);
  await page.fill("#ns-model", MODEL);
  await page.click("#ns-apply");
  await page.waitFor("the chat with its model", () => document.querySelector(".ns-llmbadge") && !document.querySelector(".ns-llmbadge.error"));
}

/** Say something in the chat and give the answer. meanwhile() handles what comes up on the way. */
export async function ask(page, message, meanwhile) {
  const before = await page.evaluate(() => document.querySelectorAll("#ns-msgs .ns-msg").length);
  await page.fill("#ns-input", message);
  await page.click("#ns-send");
  await meanwhile?.();
  await page.waitFor(`an answer to "${message}"`, (count) => document.querySelectorAll("#ns-msgs .ns-msg").length >= count + 2
    && document.querySelector(".ns-inputbar").dataset.turnActive === "false" && !document.querySelector(".ns-turn-status"), { args: [before], timeout: 60000 });
  return page.evaluate(() => [...document.querySelectorAll("#ns-msgs .ns-msg.bot")].at(-1).textContent.trim());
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
