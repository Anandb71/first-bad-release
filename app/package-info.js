// What a published package says about itself: its files, its repository and its README.
// All of it is read from jsDelivr's copy of the package.

import { checkPackageName, checkVersion, fileUrl } from "../repro-card/releases.js";

const FILES = "https://data.jsdelivr.com/v1/packages/npm/";

/** Read a text file, or give null when it is not there. */
export async function readText(url, { signal, fetch = globalThis.fetch } = {}) {
  const response = await fetch(url, { signal, credentials: "omit" });
  return response.ok ? response.text() : null;
}

/** The paths of every file in one release. */
export async function listFiles(name, version, options = {}) {
  const text = await readText(`${FILES}${checkPackageName(name)}@${checkVersion(version)}?structure=flat`, options);
  return text ? (JSON.parse(text).files ?? []).map((file) => file.name.slice(1)) : [];
}

/**
 * The GitHub repository a package.json names, as {owner, repo, shared}, or null. shared is
 * true when the package is one of several in there.
 */
export function repositoryOf(manifest) {
  const { repository } = manifest ?? {};
  const address = String(typeof repository === "string" ? repository : repository?.url ?? "");
  const match = /^(?:github:)?([\w.-]+)\/([\w.-]+)$/.exec(address) ?? /github\.com[/:]([\w.-]+)\/([\w.-]+)/.exec(address);
  return match ? { owner: match[1], repo: match[2].replace(/\.git$/, ""), shared: Boolean(repository.directory) || address.includes("/tree/") } : null;
}

/** The repository one release names, or null when it names none. It fails when nobody can tell. */
export async function readRepository(name, version, options) {
  const text = await readText(fileUrl(name, version, "package.json"), options);
  if (!text) throw new Error(`The package.json of ${name} ${version} could not be read.`);
  return repositoryOf(JSON.parse(text));
}

/** The first code samples in a README, so a test can be written the way the package is used. */
export function usageIn(readme, longest = 1200) {
  const samples = [...String(readme ?? "").matchAll(/^```[ \t]*(?:js|javascript|mjs|jsx|ts|typescript)\b[^\n]*\n([\s\S]*?)^```/gim)].map((match) => match[1].trim());
  let usage = "";
  for (const sample of samples) {
    if (usage && usage.length + sample.length > longest) break;
    usage += `${usage ? "\n\n" : ""}${sample}`;
  }
  return usage.length > longest ? `${usage.slice(0, longest)}…` : usage;
}

export async function readUsage(name, version, options) {
  const file = (await listFiles(name, version, options)).find((path) => /^readme(?:\.(?:md|markdown))?$/i.test(path));
  return file ? usageIn(await readText(fileUrl(name, version, file), options)) : "";
}
