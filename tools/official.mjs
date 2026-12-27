// Runs the challenge's own scripts on this site. They are not copied into this repository.
//
// Usage: npm run build            writes the network and discovery files
//        npm run build -- --check only says whether they are up to date
//        npm run check            the Stage 1 check, on a local server it starts itself
//
// Both need a clone of https://github.com/cognizant-ai-labs/agentic-web. Set AGENTIC_WEB to
// its folder, or put it next to this repository.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve, SITE } from "./serve.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const official = path.resolve(process.env.AGENTIC_WEB ?? path.join(ROOT, "..", "agentic-web"));

const run = (script, ...args) => new Promise((resolve) => {
  spawn(process.execPath, [path.join(official, script), ...args], { stdio: "inherit" }).once("exit", (code) => resolve(code ?? 1));
});

const [command, ...rest] = process.argv.slice(2);
if (!existsSync(path.join(official, "conformance", "check_site.mjs"))) {
  console.error(`I need the challenge's repository at ${official}.\n\n  git clone https://github.com/cognizant-ai-labs/agentic-web "${official}"\n\nor set AGENTIC_WEB to a copy you already have.`);
  process.exitCode = 2;
} else if (command === "build") {
  process.exitCode = await run("skills/agentify-website/scripts/build_network.mjs", path.join(SITE, "first_bad_release.hocon"), "--manifest", path.join(SITE, "agent-manifest.json"), ...rest);
} else if (command === "check") {
  const server = await serve();
  process.exitCode = await run("conformance/check_site.mjs", server.url, "--local-site", ...rest);
  await server.close();
} else {
  console.error("Say build or check.");
  process.exitCode = 2;
}
