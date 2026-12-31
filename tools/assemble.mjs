// Puts Can Reproduce, the maintainer's site, together in one folder that any static host can serve.
//
// Usage: npm run maintainer     writes dist/can-reproduce
//
// The folder maintainer/ holds only what is that site's own. The sandbox, the verdict, the
// chat's runtime and the fonts are in site/, where First Bad Release uses them too, so there
// is one copy to look after. A site on an origin of its own needs them all in one place, and
// it should not load code from the site whose claims it checks. So this copies them.
//
// A file from site/ keeps its place, and the imports that point into site/ are rewritten to
// match. Nothing else changes.

import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OWN = path.join(ROOT, "maintainer");
const SHARED = path.join(ROOT, "site");
/** Named after the project on Vercel, which takes the name of the folder when nobody says otherwise. */
export const DESK_FOLDER = path.join(ROOT, "dist", "can-reproduce");

/** What the page loads without importing it. The modules in site/app/ are found by their imports. */
const WHOLE = ["base.css", "fonts", "repro-card", "runtime"];

const IMPORT = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.\.?\/[^"']+)\2/g;

/** The files a module of ours imports, as paths on this computer. */
export const importsOf = (code, file) => Array.from(code.matchAll(IMPORT), ([, , , to]) => path.resolve(path.dirname(file), to));

const within = (folder, file) => file.startsWith(folder + path.sep);

async function* filesIn(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* filesIn(file);
    else yield file;
  }
}

/** Write the site to a folder and give its path. What was in there before goes, except the link to the host. */
export async function assemble(out = DESK_FOLDER) {
  await mkdir(out, { recursive: true });
  for (const name of await readdir(out)) if (name !== ".vercel") await rm(path.join(out, name), { recursive: true });

  const taken = new Set();
  const place = async (name, content) => {
    if (taken.has(name)) throw new Error(`Two files want to be ${name}. Rename the one in maintainer/.`);
    taken.add(name);
    await mkdir(path.dirname(path.join(out, name)), { recursive: true });
    await writeFile(path.join(out, name), content);
  };

  const wanted = new Set();
  for await (const file of filesIn(OWN)) {
    const name = path.relative(OWN, file);
    // The README is about the source, and the host has no use for it.
    if (name === "README.md") continue;
    if (path.extname(file) !== ".js") {
      await place(name, await readFile(file));
      continue;
    }
    const code = await readFile(file, "utf8");
    await place(name, code.replace(IMPORT, (whole, before, quote, to) => {
      const target = path.resolve(path.dirname(file), to);
      if (!within(SHARED, target)) return whole;
      wanted.add(target);
      const there = path.posix.relative(path.posix.dirname(`/${name.replaceAll("\\", "/")}`), `/${path.relative(SHARED, target).replaceAll("\\", "/")}`);
      return `${before}${quote}${there.startsWith(".") ? there : `./${there}`}${quote}`;
    }));
  }

  for (const name of WHOLE) {
    const from = path.join(SHARED, name);
    if ((await stat(from)).isDirectory()) for await (const file of filesIn(from)) await place(path.relative(SHARED, file), await readFile(file));
    else await place(name, await readFile(from));
  }
  // A Set hands out what is added to it on the way, so this follows the imports to their end.
  for (const file of wanted) {
    const code = await readFile(file, "utf8");
    for (const next of importsOf(code, file)) wanted.add(next);
    const name = path.relative(SHARED, file);
    if (!taken.has(name)) await place(name, code);
  }
  await place("LICENSE.txt", await readFile(path.join(ROOT, "LICENSE")));
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = await assemble();
  let count = 0;
  for await (const _ of filesIn(out)) count += 1;
  console.log(`Can Reproduce is ready in ${path.relative(process.cwd(), out) || "."}, ${count} files. Any static host can serve that folder.`);
}
