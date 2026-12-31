// A small driver for headless Chrome, so the browser tests need no packages.
//
// It talks to Chrome over a pipe. No debugging port is opened, and Chrome goes away by
// itself when this process does.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const PLACES = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
];

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Whether a promise settles in time. No timer is left behind, so the process can end. */
async function inTime(promise, ms) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, false); });
  return Promise.race([promise.then(() => true), late]).finally(() => clearTimeout(timer));
}

export class Chrome {
  #child;
  #profile;
  #calls = new Map();
  #sessions = new Map();
  #lastId = 0;
  #rest = "";

  static async start() {
    const binary = PLACES.find((place) => place && existsSync(place));
    if (!binary) throw new Error("Chrome was not found. Set CHROME to its path.");
    const profile = await mkdtemp(path.join(os.tmpdir(), "first-bad-release-"));
    const chrome = new Chrome();
    chrome.#profile = profile;
    chrome.#child = spawn(binary, [
      "--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
      "--disable-background-networking", "--disable-component-update", "--disable-extensions", "--disable-sync", "--mute-audio", "--hide-scrollbars",
      // Chrome's own questions to Google are off, so what a test sees is what the page asks for.
      "--disable-features=AutofillServerCommunication,PreconnectToSearch,AimEnabled",
      "about:blank",
    ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
    chrome.#child.once("exit", () => {
      for (const { reject } of chrome.#calls.values()) reject(new Error("Chrome stopped."));
      chrome.#calls.clear();
    });
    chrome.#child.stdio[4].setEncoding("utf8").on("data", (text) => chrome.#receive(text));
    chrome.#child.stdio[3].on("error", () => {});
    await chrome.send("Browser.getVersion");
    return chrome;
  }

  async version() {
    return (await this.send("Browser.getVersion")).product;
  }

  /**
   * Answer the requests for some addresses from here, so that nothing goes out for them. This
   * holds for every page, frame and worker of this Chrome.
   *
   * patterns: such as "https://example.com/*". respond(url) gives {status, headers, body}.
   */
  async answer(patterns, respond) {
    this.#sessions.set(undefined, async (method, { requestId, request }) => {
      if (method !== "Fetch.requestPaused") return;
      const { status = 200, headers = {}, body = "" } = await respond(request.url);
      // The page that asked may be gone by now.
      await this.send("Fetch.fulfillRequest", {
        requestId, responseCode: status, body: Buffer.from(body).toString("base64"),
        responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })),
      }).catch(() => {});
    });
    await this.send("Fetch.enable", { patterns: patterns.map((urlPattern) => ({ urlPattern })) });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = ++this.#lastId;
    return new Promise((resolve, reject) => {
      this.#calls.set(id, { resolve, reject, method });
      this.#child.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }

  #receive(text) {
    const messages = (this.#rest + text).split("\0");
    this.#rest = messages.pop();
    for (const message of messages) {
      const { id, sessionId, method, params, result, error } = JSON.parse(message);
      if (id) {
        const call = this.#calls.get(id);
        this.#calls.delete(id);
        if (error) call?.reject(new Error(`${call.method}: ${error.message}`));
        else call?.resolve(result);
      } else {
        this.#sessions.get(sessionId)?.(method, params);
      }
    }
  }

  /**
   * Open a page the way a new visitor would: with no storage, no cookies and no cache.
   *
   * proxy is the address of a proxy for this visitor. Addresses on this computer go around it.
   * beside is a page that is open already. The new one is another tab of the same visitor.
   */
  async open(url, { width = 1280, height = 900, mobile = false, proxy, beside } = {}) {
    const browserContextId = beside?.visitor ?? (await this.send("Target.createBrowserContext", proxy ? { proxyServer: proxy } : {})).browserContextId;
    const downloads = path.join(this.#profile, "downloads", browserContextId);
    await this.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads, browserContextId });
    // Only a new window has a size. Another tab takes its size from the line with resize below.
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank", browserContextId, ...(beside ? {} : { width, height }) });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(this, sessionId, browserContextId, downloads);
    this.#sessions.set(sessionId, (method, params) => page.receive(method, params));
    await Promise.all(["Page.enable", "Runtime.enable", "Log.enable", "Network.enable", "DOM.enable"].map((method) => page.send(method)));
    // Several pages are open at once, and each one behaves as if it were in front.
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.resize({ width, height, mobile });
    await page.goto(url);
    return page;
  }

  async close() {
    const gone = new Promise((resolve) => {
      if (this.#child.exitCode !== null || this.#child.signalCode) resolve();
      else this.#child.once("exit", resolve);
    });
    this.send("Browser.close").catch(() => {});
    if (!await inTime(gone, 4000)) this.#child.kill("SIGKILL");
    await gone;
    await rm(this.#profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

export class Page {
  #chrome;
  #session;
  #context;
  #downloads;
  #loaded = null;

  /** Everything that went wrong on the page: uncaught errors, blocked requests, console errors. */
  errors = [];
  /** Every address the page asked for. */
  requests = [];

  constructor(chrome, session, context, downloads) {
    this.#chrome = chrome;
    this.#session = session;
    this.#context = context;
    this.#downloads = downloads;
  }

  /** Whose page this is. Tabs of one visitor share their storage and cookies. */
  get visitor() {
    return this.#context;
  }

  send(method, params) {
    return this.#chrome.send(method, params, this.#session);
  }

  receive(method, params) {
    if (method === "Page.loadEventFired") this.#loaded?.();
    else if (method === "Runtime.exceptionThrown") this.errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    else if (method === "Runtime.consoleAPICalled" && params.type === "error") this.errors.push(params.args.map((arg) => arg.description ?? arg.value).join(" "));
    else if (method === "Log.entryAdded" && params.entry.level === "error") this.errors.push(`${params.entry.text} ${params.entry.url ?? ""}`.trim());
    else if (method === "Network.requestWillBeSent") this.requests.push({ url: params.request.url, method: params.request.method });
  }

  async goto(url) {
    const loaded = new Promise((resolve) => { this.#loaded = resolve; });
    const { errorText, loaderId } = await this.send("Page.navigate", { url });
    if (errorText) throw new Error(`${url}: ${errorText}`);
    // A change after the # is not a new page. It has no loader, and nothing loads.
    if (loaderId && !await inTime(loaded, 30000)) throw new Error(`${url} did not load within 30 seconds.`);
  }

  resize({ width, height = 900, mobile = false }) {
    return this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  }

  /** Run a function in the page with plain arguments and give back what it returns. */
  async evaluate(work, ...args) {
    const expression = typeof work === "string" ? work : `(${work})(...${JSON.stringify(args)})`;
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  /** Wait until a function in the page gives something truthy, and return it. */
  async waitFor(what, work, { timeout = 30000, args = [] } = {}) {
    const end = Date.now() + timeout;
    for (;;) {
      const value = await this.evaluate(work, ...args).catch((error) => {
        // The page may be loading again. Ask the new one.
        if (!/context|navigated/i.test(error.message)) throw error;
      });
      if (value) return value;
      if (Date.now() > end) throw new Error(`Waited ${timeout / 1000} seconds for ${what}.`);
      await pause(100);
    }
  }

  /** Click with a real mouse event, where a person would. */
  async click(selector) {
    const spot = await this.waitFor(`${selector} to be clickable`, async (query) => {
      const element = document.querySelector(query);
      if (!element || element.disabled) return null;
      element.scrollIntoView({ block: "center", behavior: "instant" });
      const before = element.getBoundingClientRect();
      await new Promise((resolve) => setTimeout(resolve, 40));
      const box = element.getBoundingClientRect();
      // Nobody hits a button that is still moving, because the page scrolls or grows.
      if (!box.width || !box.height || box.x !== before.x || box.y !== before.y) return null;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      const top = document.elementFromPoint(x, y);
      return top && (element.contains(top) || top.contains(element)) ? { x, y } : null;
    }, { args: [selector], timeout: 10000 });
    for (const type of ["mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, ...spot, button: "left", clickCount: 1 });
  }

  /** Replace what a field holds by typing into it. */
  async fill(selector, text) {
    await this.evaluate((query) => {
      const field = document.querySelector(query);
      field.scrollIntoView({ block: "center", behavior: "instant" });
      field.focus();
      field.select();
    }, selector);
    if (text) await this.send("Input.insertText", { text });
    else await this.press("Delete");
  }

  async press(key, { modifiers = 0 } = {}) {
    const codes = { Enter: 13, Tab: 9, Escape: 27, Delete: 46, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, " ": 32 };
    const event = { key, code: key === " " ? "Space" : key, windowsVirtualKeyCode: codes[key], modifiers };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...event, ...(key === "Enter" ? { text: "\r" } : key === " " ? { text: " " } : {}) });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }

  /** Choose a file from this computer in a file field. */
  async chooseFile(selector, file) {
    const { root } = await this.send("DOM.getDocument");
    const { nodeId } = await this.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    await this.send("DOM.setFileInputFiles", { nodeId, files: [file] });
  }

  /** Save a picture of the page. full takes in what is below the fold too. */
  async screenshot(file, { full = false } = {}) {
    const options = { format: "png" };
    if (full) {
      const { cssContentSize } = await this.send("Page.getLayoutMetrics");
      Object.assign(options, { captureBeyondViewport: true, clip: { x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1 } });
    }
    await writeFile(file, Buffer.from((await this.send("Page.captureScreenshot", options)).data, "base64"));
  }

  /** Say yes to something that Chrome itself asks a visitor on this site, such as "loopback-network". */
  async allow(name) {
    const origin = await this.evaluate(() => location.origin);
    await this.#chrome.send("Browser.setPermission", { permission: { name }, setting: "granted", origin, browserContextId: this.#context });
  }

  /** Wait for a download to finish, and give its path and what is in it. */
  async download(name, timeout = 10000) {
    const file = path.join(this.#downloads, name);
    for (const end = Date.now() + timeout; Date.now() < end; await pause(100)) if (existsSync(file)) return { file, text: await readFile(file, "utf8") };
    throw new Error(`${name} was not saved.`);
  }

  /** Send the visitor away, with all of their tabs and everything they had stored. */
  close() {
    return this.#chrome.send("Target.disposeBrowserContext", { browserContextId: this.#context }).catch(() => {});
  }
}
