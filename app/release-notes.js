// What the maintainers wrote about one release.
//
// Looks at the GitHub release first, then at the changelog inside the package, then at the
// changelog in the repository. Nothing here decides anything: the notes only help a person,
// or the agent, tell a bug from a change made on purpose.

import { fileUrl } from "../repro-card/releases.js";
import { listFiles, readRepository, readText } from "./package-info.js";

const LONGEST = 1500;
/** Notes are written by strangers, so no more than this is read of a text or a file. */
const MOST_TEXT = 20000;
const MOST_FILE = 2000000;
const COMPARE = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/compare\/[\w.@%/+-]+/;
const COMPARE_LINE = new RegExp(`^.*${COMPARE.source}.*$`, "m");
const CHANGELOG = /^(?:changelog|changes|history|release[-_]?notes)(?:\.(?:md|markdown|txt))?$/i;

/** Tags people write in their notes. Anything else, such as Promise<string>, is no tag. */
const TAG = /<\/?(?:a|b|blockquote|br|code|del|details|div|em|h[1-6]|hr|i|img|ins|kbd|li|ol|p|picture|pre|s|small|source|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|u|ul|video)(?:[ \t/][^<>\n]*)?>/gi;

/**
 * Find the notes for one release.
 *
 * Gives {version, found, text, link, compare, date, reason, remark}. text is plain text, cut
 * to a length that fits a chat. compare is the maintainers' own link to the code changes, if
 * they gave one. When nothing is found, reason says where I looked. remark is there when the
 * notes are about more than this package.
 */
export async function readReleaseNotes(name, version, options = {}) {
  const repository = await readRepository(name, version, options).catch(() => null);
  const home = repository && `${repository.owner}/${repository.repo}`;
  const [own, plain] = [`${name}@${version}`, [`v${version}`, version]];
  const release = (...tags) => () => home && readGitHubRelease(home, tags, options);
  const inPackage = () => readOwnChangelog(name, version, options);
  const inRepository = () => home && readChangelog(`https://cdn.jsdelivr.net/gh/${home}/CHANGELOG.md`, `https://github.com/${home}/blob/HEAD/CHANGELOG.md`, name, version, options);
  // Where several packages share a repository, a tag such as v2.0.0 may belong to any of them.
  const places = repository?.shared ? [release(own), inPackage, release(...plain), inRepository] : [release(...plain, own), inPackage, inRepository];
  const remark = "These notes are for the whole repository, which holds other packages too.";
  let empty = null;
  let busy = false;
  for (const [index, read] of places.entries()) {
    const notes = await read();
    if (notes?.text) return { version, found: true, ...notes, ...(repository?.shared && index > 1 ? { remark } : {}) };
    busy ||= Boolean(notes?.busy);
    if (notes?.link) empty ??= notes;
  }
  if (empty) return { version, found: false, text: "", link: empty.link, date: empty.date, reason: `The GitHub release for ${version} has no text, and I found no changelog entry for it.` };
  return {
    version, found: false, text: "", date: null,
    link: home ? `https://github.com/${home}/releases` : null,
    reason: busy ? "GitHub answers only 60 of these questions an hour from one address, and that is used up. The link still works."
      : home ? `I found no notes for ${version} on GitHub or in a changelog.` : `The package names no GitHub repository, and it has no changelog entry for ${version}.`,
  };
}

/** The GitHub release with one of these tags. Every question counts towards GitHub's limit, so the likeliest goes first. */
async function readGitHubRelease(home, tags, { signal, fetch = globalThis.fetch } = {}) {
  for (const tag of tags) {
    const response = await fetch(`https://api.github.com/repos/${home}/releases/tags/${encodeURIComponent(tag)}`, { signal, credentials: "omit" });
    if (response.status === 403 || response.status === 429) return { busy: true };
    if (!response.ok) continue;
    const { body, html_url: link, published_at: date } = await response.json();
    const markdown = String(body ?? "").slice(0, MOST_TEXT);
    return { text: plainText(markdown.replace(COMPARE_LINE, "")), link, compare: COMPARE.exec(markdown)?.[0] ?? null, date: date?.slice(0, 10) ?? null };
  }
  return null;
}

/** The entry in the changelog that was published with the package. */
async function readOwnChangelog(name, version, options) {
  const file = (await listFiles(name, version, options)).find((path) => CHANGELOG.test(path));
  if (!file) return null;
  const url = fileUrl(name, version, file);
  return readChangelog(url, url, name, version, options);
}

async function readChangelog(url, link, name, version, options) {
  const text = plainText(sectionFor(version, await readText(url, options), name));
  return text ? { text, link, compare: null, date: null } : null;
}

/**
 * The version a heading starts with, or "". A date, or the name of the package, may come
 * first. Links are left out, since they often name the release before as well.
 */
function versionIn(heading, name) {
  const text = heading.slice(0, 300).replace(/\([^()]*\)|https?:\S+/g, " ").replace(/^[^a-z0-9@]+/i, "");
  const rest = name && text.startsWith(name) ? text.slice(name.length).replace(/^[@\s]+/, "") : text;
  return /^(?:\d{4}([-/.])\d\d?\1\d\d?\W+)?(?:(?:version|release)\W+)?v?(\d+\.\d+\.\d+(?:[-+][\w.+-]*\w)?)/i.exec(rest)?.[2] ?? "";
}

/** The part of a changelog under the heading of one version, or "". */
export function sectionFor(version, changelog, name = "") {
  const lines = String(changelog ?? "").slice(0, MOST_FILE).split(/\r?\n/);
  // A heading is a line with # in front, or one underlined with === or a row of hyphens.
  const levelOf = (index) => /^(#{1,5})\s/.exec(lines[index])?.[1].length ?? ({ "=": 1, "-": 2 }[/^([=-])\1{2,}\s*$/.exec(lines[index + 1] ?? "")?.[1]] ?? 0);
  const start = lines.findIndex((line, index) => line.includes(version) && levelOf(index) && versionIn(line, name) === version);
  if (start < 0) return "";
  const level = levelOf(start);
  // Some changelogs put patch releases one level below the others, so any version ends it too.
  const length = lines.slice(start + 1).findIndex((line, index) => {
    const next = levelOf(start + 1 + index);
    return next && (next <= level || versionIn(line, name));
  });
  const body = lines.slice(start + 1, length < 0 ? undefined : start + 1 + length);
  if (/^[=-]{3,}\s*$/.test(body[0] ?? "")) body.shift();
  return body.join("\n").trim();
}

/** Leave out everything between two marks, such as <!-- and -->. */
function without(text, open, close) {
  let rest = text;
  let kept = "";
  for (let from = rest.indexOf(open); from >= 0; from = rest.indexOf(open)) {
    const to = rest.indexOf(close, from + open.length);
    if (to < 0) break;
    kept += rest.slice(0, from);
    rest = rest.slice(to + close.length);
  }
  return kept + rest;
}

/**
 * Markdown as plain text, without its marks.
 *
 * The page reads this while a visitor waits, so no text may make a pattern slow: each one
 * stops at the next mark of its kind, and rows of spaces are gone before the rest looks.
 */
export function plainText(markdown, longest = LONGEST) {
  const text = without(String(markdown ?? "").slice(0, MOST_TEXT), "<!--", "-->")
    .replace(/\r\n?/g, "\n")
    // Spaces at the start of a line show how deep a list goes. Elsewhere one is enough.
    .replace(/[ \t]{2,}/g, (row, at, whole) => (at === 0 || whole[at - 1] === "\n" ? row.slice(0, 8) : " "))
    .replace(/<(https?:[^<>\s]*)>/g, "$1")
    .replace(TAG, "")
    .replace(/!\[[^[\]\n]*\]\([^()\n]*\)/g, "")
    .replace(/\[([^[\]\n]*)\]\([^()\n]*\)/g, "$1")
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, "")
    .replace(/^([ \t]*)[*+-][ \t]+/gm, "$1• ")
    .replace(/(\*\*|__)([^*_\n]+)\1/g, "$2")
    // A commit's short hash at the end of a line means nothing here.
    .replace(/[ \t]\(?(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,40}\)?[ \t]*$/gm, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > longest ? `${text.slice(0, longest).trimEnd()}…` : text;
}
