// Runs the challenge's own scripts on both sites. They are not copied into this repository.
//
// Usage: npm run build            writes the network and discovery files
//        npm run build -- --check only says whether they are up to date
//        npm run check            the Stage 1 check, on local servers it starts itself
//        npm run check:partners   whether the agents of each site can ask the other one
//
// All of them need a clone of https://github.com/cognizant-ai-labs/agentic-web. Set
// AGENTIC_WEB to its folder, or put it next to this repository.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DESK, REPORTER } from "../site/app/sites.js";
import { assemble } from "./assemble.mjs";
import { serve, SITE } from "./serve.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MAINTAINER = path.join(ROOT, "maintainer");
const official = path.resolve(process.env.AGENTIC_WEB ?? path.join(ROOT, "..", "agentic-web"));

/** asker: the live address of the site whose agents ask this one. */
const SITES = [
  { name: "First Bad Release", source: SITE, network: "first_bad_release", folder: () => SITE, asker: DESK.home },
  // Its runtime is the one in site/. What gets checked is the folder that gets hosted.
  { name: "Can Reproduce", source: MAINTAINER, network: "can_reproduce", folder: () => assemble(), asker: REPORTER.home },
];

/** Run one of the scripts to its end and give {code, output}. */
const run = (script, ...args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(official, script), ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => { output += text; });
  child.once("close", (code) => resolve({ code: code ?? 1, output }));
});

/** Serve a site for as long as a script reads it. */
async function served({ folder }, script) {
  const server = await serve({ root: await folder() });
  try {
    return await script(server.url);
  } finally {
    await server.close();
  }
}

const COMMANDS = {
  build: ({ source, network }, rest) => run("skills/agentify-website/scripts/build_network.mjs", path.join(source, `${network}.hocon`), "--manifest", path.join(source, "agent-manifest.json"), "--runtime", path.join(SITE, "runtime"), ...rest),
  check: (site, rest) => served(site, (url) => run("conformance/check_site.mjs", url, "--local-site", ...rest)),
  partners: (site, rest) => served(site, (url) => run("skills/agentify-website/scripts/check_partner.mjs", `${url}${site.network}`, "--origin", new URL(site.asker).origin, ...rest)),
};

const [command, ...rest] = process.argv.slice(2);
if (!Object.hasOwn(COMMANDS, command)) {
  console.error("Say build, check or partners.");
  process.exitCode = 2;
} else if (!existsSync(path.join(official, "conformance", "check_site.mjs"))) {
  console.error(`I need the challenge's repository at ${official}.\n\n  git clone https://github.com/cognizant-ai-labs/agentic-web "${official}"\n\nor set AGENTIC_WEB to a copy you already have.`);
  process.exitCode = 2;
} else {
  // The two do not depend on each other, so they run at the same time and report in turn.
  const reports = SITES.map((site) => COMMANDS[command](site, rest));
  for (const [index, { name }] of SITES.entries()) {
    const { code, output } = await reports[index];
    console.log(`${index ? "\n" : ""}== ${name} ==\n${output.trimEnd()}`);
    process.exitCode = Math.max(process.exitCode ?? 0, code);
  }
}
