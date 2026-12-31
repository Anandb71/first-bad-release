// The published releases of an npm package, and where to load each one from.
//
// Both come from jsDelivr: its data API lists every version npm has, and its /+esm build of
// a version is an ES module a browser can import.

const LIST = "https://data.jsdelivr.com/v1/packages/npm/";
const FILES = "https://cdn.jsdelivr.net/npm/";
const NAME = /^(?:@[a-z0-9~-][\w.~-]*\/)?[a-z0-9~-][\w.~-]*$/i;
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** npm does not have what was asked for. Asking again gives the same answer. */
export class NotOnNpm extends Error {}

/** A package name that is safe to put in a URL, or an error in plain words. */
export function checkPackageName(value) {
  const name = String(value ?? "").trim();
  if (!name) throw new Error("Name an npm package first.");
  if (name.length > 214 || !NAME.test(name)) throw new Error(`"${name.slice(0, 60)}" is not an npm package name.`);
  return name;
}

export function parseVersion(value) {
  const match = VERSION.exec(String(value ?? ""));
  if (!match) return null;
  const [, major, minor, patch, pre] = match;
  return { numbers: [Number(major), Number(minor), Number(patch)], pre: pre ? pre.split(".") : [] };
}

export function checkVersion(value) {
  const version = String(value ?? "").trim().replace(/^v(?=\d)/, "");
  if (!parseVersion(version)) throw new Error(`"${version.slice(0, 60)}" is not a version such as 1.2.3.`);
  return version;
}

/** Order two versions as semver does: by number, and a prerelease before its release. */
export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return a ? 1 : b ? -1 : String(left).localeCompare(String(right));
  for (let i = 0; i < 3; i += 1) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] - b.numbers[i];
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i += 1) {
    const [x, y] = [a.pre[i], b.pre[i]];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const [xIsNumber, yIsNumber] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (xIsNumber && yIsNumber) return Number(x) - Number(y);
    if (xIsNumber !== yIsNumber) return xIsNumber ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

const isPrerelease = (version) => parseVersion(version)?.pre.length > 0;

/** Oldest first. Prereleases are left out, unless the package has nothing else. */
export function orderReleases(versions) {
  const known = [...new Set(versions)].filter((version) => parseVersion(version)).sort(compareVersions);
  const stable = known.filter((version) => !isPrerelease(version));
  return stable.length ? stable : known;
}

/** Keep the releases from one version up to another, both included. Either end may be empty. */
export function withinRange(versions, from, to) {
  return versions.filter((version) => (!from || compareVersions(version, from) >= 0) && (!to || compareVersions(version, to) <= 0));
}

/**
 * Ask jsDelivr for every published release of a package.
 *
 * Gives {name, latest, versions, prereleases}: versions oldest first, and how many
 * prereleases were left out.
 */
export async function fetchReleases(packageName, { signal, fetch = globalThis.fetch } = {}) {
  const name = checkPackageName(packageName);
  let response;
  try {
    response = await fetch(LIST + name, { signal, credentials: "omit" });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("Could not reach jsDelivr for the list of releases. Check your connection and try again.");
  }
  if (response.status === 404) throw new NotOnNpm(`npm has no package called "${name}".`);
  if (!response.ok) throw new Error(`jsDelivr answered ${response.status} for the list of releases. Try again in a moment.`);
  const all = (await response.json()).versions?.map((entry) => entry.version) ?? [];
  const versions = orderReleases(all);
  if (!versions.length) throw new NotOnNpm(`npm lists no usable releases of "${name}".`);
  return {
    name,
    latest: versions.at(-1),
    versions,
    prereleases: all.filter(isPrerelease).length - versions.filter(isPrerelease).length,
  };
}

/** The browser build of one release. */
export const moduleUrl = (name, version) => `${FILES}${checkPackageName(name)}@${checkVersion(version)}/+esm`;

/** One file of one release, such as package.json. */
export const fileUrl = (name, version, path) => `${FILES}${checkPackageName(name)}@${checkVersion(version)}/${path}`;
