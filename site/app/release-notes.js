// What the maintainers wrote about one release.
//
// Looks at the GitHub release first, then at the changelog inside the package, then at the
// changelog in the repository. Nothing here decides anything: the notes only help a person,
// or the agent, tell a bug from a change made on purpose.

import { fileUrl } from "../repro-card/releases.js";
import { listFiles, readRepository, readText } from "./package-info.js";

const LONGEST = 1500;
const COMPARE = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/compare\/[\w.@%/+-]+/;
const COMPARE_LINE = new RegExp(`^.*${COMPARE.source}.*$`, "m");
const CHANGELOG = /^(?:changelog|changes|history|release[-_]?notes)(?:\.(?:md|markdown|txt))?$/i;

/**
 * Find the notes for one release.
 *
 * Gives {version, found, text, link, compare, date, reason}. text is plain text, cut to a
 * length that fits a chat. compare is the maintainers' own link to the code changes, if
 * they gave one. When nothing is found, reason says where I looked.
 */
export async function readReleaseNotes(name, version, options = {}) {
  const repository = await readRepository(name, version, options);
  const release = repository && await readGitHubRelease(repository, name, version, options);
  if (release?.text) return { version, found: true, ...release };
  const changelog = await readChangelog(repository, name, version, options);
  if (changelog) return { version, found: true, date: null, ...changelog };
  if (release?.link) return { version, found: false, text: "", link: release.link, date: release.date, reason: `The GitHub release for ${version} has no text, and I found no changelog entry for it.` };
  const place = repository ? `${repository.owner}/${repository.repo}` : "";
  return {
    version, found: false, text: "", date: null,
    link: place ? `https://github.com/${place}/releases` : null,
    reason: release?.busy
      ? "GitHub answers only 60 of these questions an hour from one address, and that is used up. The link still works."
      : place ? `I found no notes for ${version} on GitHub or in a changelog.` : `The package names no GitHub repository, and it has no changelog entry for ${version}.`,
  };
}

async function readGitHubRelease({ owner, repo }, name, version, { signal, fetch = globalThis.fetch } = {}) {
  for (const tag of [`v${version}`, version, `${name}@${version}`]) {
    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`, { signal, credentials: "omit" });
    if (response.status === 403 || response.status === 429) return { busy: true };
    if (!response.ok) continue;
    const { body, html_url: link, published_at: date } = await response.json();
    const compare = COMPARE.exec(body)?.[0] ?? null;
    return { text: plainText(String(body ?? "").replace(COMPARE_LINE, "")), link, compare, date: date?.slice(0, 10) ?? null };
  }
  return null;
}

async function readChangelog(repository, name, version, options) {
  const file = (await listFiles(name, version, options)).find((path) => CHANGELOG.test(path));
  const places = file ? [{ url: fileUrl(name, version, file), link: fileUrl(name, version, file) }] : [];
  if (repository) {
    const place = `${repository.owner}/${repository.repo}`;
    places.push({ url: `https://cdn.jsdelivr.net/gh/${place}/CHANGELOG.md`, link: `https://github.com/${place}/blob/HEAD/CHANGELOG.md` });
  }
  for (const { url, link } of places) {
    const text = plainText(sectionFor(version, await readText(url, options)));
    if (text) return { text, link, compare: null };
  }
  return null;
}

/** The part of a changelog under the heading that names a version, or "". */
export function sectionFor(version, changelog) {
  const lines = String(changelog ?? "").split(/\r?\n/);
  // A heading is a line with # in front, or one underlined with === or a row of hyphens.
  const levelOf = (index) => /^(#{1,5})\s/.exec(lines[index])?.[1].length ?? ({ "=": 1, "-": 2 }[/^([=-])\1{2,}\s*$/.exec(lines[index + 1] ?? "")?.[1]] ?? 0);
  const exact = new RegExp(`(?:^|[^\\d.])${version.replace(/[.+]/g, "\\$&")}(?![\\d-]|\\.\\d)`);
  const start = lines.findIndex((line, index) => levelOf(index) && exact.test(line));
  if (start < 0) return "";
  const level = levelOf(start);
  const length = lines.slice(start + 1).findIndex((line, index) => {
    const next = levelOf(start + 1 + index);
    return next && next <= level;
  });
  const body = lines.slice(start + 1, length < 0 ? undefined : start + 1 + length);
  if (/^[=-]{3,}\s*$/.test(body[0] ?? "")) body.shift();
  return body.join("\n").trim();
}

/** Markdown as plain text, without its marks. */
export function plainText(markdown, longest = LONGEST) {
  const text = String(markdown ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?[a-z][^>\n]*>/gi, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, "")
    .replace(/^(\s*)[*+-]\s+/gm, "$1• ")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    // A commit's short hash at the end of a line means nothing here.
    .replace(/[ \t]+\(?(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\)?[ \t]*$/gm, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/(\S)[ \t]{2,}/g, "$1 ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > longest ? `${text.slice(0, longest).trimEnd()}…` : text;
}
