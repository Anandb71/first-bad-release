// Serves the site folder on this computer, with no dependencies.
//
// Usage: npm start            opens on http://127.0.0.1:8080/
//        npm start -- 9000    uses another port
//
// Every file may be read by other sites, as on GitHub Pages. That is how an agent on
// another page finds this one.

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

/** Start serving a folder. Gives {url, close}. Port 0 picks a free one. */
export async function serve({ root = SITE, host = "127.0.0.1", port = 0 } = {}) {
  const server = createServer(async (request, response) => {
    const send = (status, headers = {}, body = "") => {
      response.writeHead(status, { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", ...headers });
      response.end(body);
    };
    if (request.method === "OPTIONS") {
      send(204, { "Access-Control-Allow-Methods": "GET, HEAD", "Access-Control-Allow-Headers": "*" });
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      send(405, { Allow: "GET, HEAD" });
      return;
    }
    const file = await find(root, request.url);
    if (!file) {
      send(404, { "Content-Type": "text/html; charset=utf-8" }, "<!doctype html><title>Not found</title><p>There is no such page. <a href=\"/\">Back to the start</a></p>");
      return;
    }
    response.writeHead(200, {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
      "Content-Length": file.size,
      "Content-Type": TYPES[path.extname(file.path)] ?? "application/octet-stream",
    });
    if (request.method === "HEAD") response.end();
    else createReadStream(file.path).on("error", () => response.destroy()).pipe(response);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(port, host, resolve));
  return {
    url: `http://${host}:${server.address().port}/`,
    close: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
}

/** The file a request asks for, or null. Nothing outside the folder is ever served. */
async function find(root, requestUrl) {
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 8080);
  try {
    const { url } = await serve({ port });
    console.log(`First Bad Release is open at ${url}\nPress Ctrl and C to stop.`);
  } catch (error) {
    console.error(error.code === "EADDRINUSE" ? `Port ${port} is taken. Try another one: npm start -- ${port + 1}` : error.message);
    process.exitCode = 1;
  }
}
