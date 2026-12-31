// Serves the two sites on this computer, with no dependencies.
//
// Usage: npm start            First Bad Release on http://127.0.0.1:8080/ and
//                             Can Reproduce on http://localhost:8081/
//        npm start -- 9000    uses the ports 9000 and 9001
//
// 127.0.0.1 and localhost are the same computer, but to a browser they are two origins. So the
// sites are as much strangers to each other here as they are live.
//
// Every file may be read by other sites, as on GitHub Pages and on Vercel. That is how an
// agent on another page finds these two.

import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DESK, REPORTER } from "../site/app/sites.js";
import { assemble } from "./assemble.mjs";

export const SITE = fileURLToPath(new URL("../site/", import.meta.url));

const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".hocon": "text/plain; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

/** What a host says a file is. */
export const typeOf = (file) => TYPES[path.extname(file)] ?? "application/octet-stream";

/**
 * Start serving a folder. Gives {url, close}. Port 0 picks a free one.
 *
 * host: what the address calls this computer, 127.0.0.1 or localhost.
 * at: the path the folder is found at. Every other path leads there.
 * swap: pairs of texts. Wherever a text file says the first, it is sent out with the second.
 */
export async function serve({ root = SITE, host = "127.0.0.1", port = 0, at = "/", swap = [] } = {}) {
  const server = createServer(async (request, response) => {
    const send = (status, headers = {}, body = "") => {
      response.writeHead(status, { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(body), ...headers });
      response.end(request.method === "HEAD" ? "" : body);
    };
    if (request.method === "OPTIONS") {
      send(204, { "Access-Control-Allow-Methods": "GET, HEAD", "Access-Control-Allow-Headers": "*" });
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      send(405, { Allow: "GET, HEAD" });
      return;
    }
    if (!request.url.startsWith(at)) {
      send(302, { Location: `${at}${request.url.replace(/^\/+/, "")}` });
      return;
    }
    const file = await findFile(root, `/${request.url.slice(at.length)}`);
    if (!file) {
      send(404, { "Content-Type": "text/html; charset=utf-8" }, "<!doctype html><title>Not found</title><p>There is no such page. <a href=\"/\">Back to the start</a></p>");
      return;
    }
    const type = typeOf(file.path);
    if (swap.length && /^text|json/.test(type)) {
      const body = swap.reduce((text, [from, to]) => text.replaceAll(from, to), await readFile(file.path, "utf8"));
      send(200, { "Content-Type": type }, body);
      return;
    }
    response.writeHead(200, {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
      "Content-Length": file.size,
      "Content-Type": type,
    });
    if (request.method === "HEAD") response.end();
    else createReadStream(file.path).on("error", () => response.destroy()).pipe(response);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  return {
    url: `http://${host}:${server.address().port}${at}`,
    close: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
}

/** The file a request asks for, or null. Nothing outside the folder is ever served. */
export async function findFile(root, requestUrl) {
  let name;
  try {
    name = decodeURIComponent(new URL(requestUrl, "http://localhost").pathname);
  } catch {
    return null;
  }
  const folder = path.resolve(root);
  let target = path.join(folder, name);
  if (name.includes("\0") || (target !== folder && !target.startsWith(folder + path.sep))) return null;
  let info = await stat(target).catch(() => null);
  if (info?.isDirectory()) {
    target = path.join(target, "index.html");
    info = await stat(target).catch(() => null);
  }
  return info?.isFile() ? { path: target, size: info.size } : null;
}

/**
 * Serve both sites, each on an origin of its own, and have them work with each other instead
 * of with the live ones. Gives {reporter, desk, close}, with {url, close} for each of the two.
 *
 * folder: where to put Can Reproduce together, if not in dist/.
 */
export async function serveBoth({ port = 0, folder } = {}) {
  // The addresses are known once both of them listen, and nobody asks for a page before that.
  const swap = [];
  const reporter = await serve({ port, at: new URL(REPORTER.home).pathname, swap });
  const desk = await assemble(folder).then((root) => serve({ root, host: "localhost", port: port && port + 1, swap })).catch(async (error) => {
    await reporter.close();
    throw error;
  });
  const origins = [[REPORTER.home, reporter.url], [DESK.home, desk.url]].map((pair) => pair.map((address) => new URL(address).origin));
  swap.push(...origins, ["frame-src 'self' https:", `frame-src 'self' https: ${origins.map(([, here]) => here).join(" ")}`]);
  return { reporter, desk, close: () => Promise.all([reporter.close(), desk.close()]) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 8080);
  try {
    const { reporter, desk } = await serveBoth({ port });
    console.log(`First Bad Release is open at ${reporter.url}
Can Reproduce is open at ${desk.url}
Here the two work with each other, and not with the live sites. Start this again after a change in maintainer/.
Press Ctrl and C to stop.`);
  } catch (error) {
    console.error(error.code === "EADDRINUSE" ? `Port ${error.port} is taken. Try two other ones: npm start -- ${port + 10}` : error.message);
    process.exitCode = 1;
  }
}
