// Cards to try the desk with. The first is real, made by First Bad Release on 27 December 2026.
// The other three are made up, each to show one reason to send a card back. The page says so.

import { FORMAT } from "../../site/repro-card/card.js";

const card = (more) => ({ format: FORMAT, made: "2026-12-27T11:45:49.991Z", runs: 2, limitMs: 2000, ...more });

/** The same answer for several releases. */
const all = (versions, answer) => Object.fromEntries(versions.split(" ").map((version) => [version, answer]));

const good = { value: true };
const bad = { threw: "SyntaxError", message: "SyntaxError: Invalid regular expression: /a\\-b/u: Invalid escape" };

const HYPHEN = card({
  title: "An escaped hyphen breaks unicode patterns",
  package: "escape-string-regexp",
  test: "const escape = pkg.default;\nreturn new RegExp(escape('a-b'), 'u').test('a-b');",
  expect: true,
  answers: { ...all("1.0.0 1.0.1 1.0.2 1.0.3 1.0.4 1.0.5", good), "2.0.0": bad, ...all("3.0.0 4.0.0 5.0.0", good) },
});

export const SAMPLES = [
  {
    id: "holds-up",
    label: "One that holds up",
    about: "A real card about escape-string-regexp.",
    card: HYPHEN,
  },
  {
    id: "forged",
    label: "One with forged answers",
    about: "The same card. Somebody blames 5.0.0 and clears 2.0.0.",
    madeUp: true,
    card: { ...HYPHEN, title: "5.0.0 breaks unicode patterns", answers: { ...HYPHEN.answers, "2.0.0": good, "5.0.0": bad } },
  },
  {
    id: "does-not-reproduce",
    label: "One that does not reproduce",
    about: "It says pretty-bytes writes KB where it should write kB.",
    madeUp: true,
    card: card({
      title: "Since 7.0.0 the unit is KB and not kB",
      package: "pretty-bytes",
      test: "return pkg.default(1337);",
      expect: "1.34 kB",
      answers: { ...all("6.1.0 6.1.1", { value: "1.34 kB" }), ...all("7.0.0 7.0.1 7.1.0 7.1.1 7.1.2 7.1.3 7.2.0", { value: "1.34 KB" }) },
    }),
  },
  {
    id: "cannot-run",
    label: "One that cannot run here",
    about: "It is about commander, which needs Node.",
    madeUp: true,
    card: card({
      title: "A command forgets its name",
      package: "commander",
      test: "return new pkg.Command().name('build').name();",
      expect: "build",
      answers: { "13.0.0": { value: "build" }, "13.1.0": { value: "build" }, "14.0.0": { value: "" } },
    }),
  },
];

/** The sample with an id, or an error that names the ones there are. */
export function sampleCalled(id) {
  const sample = SAMPLES.find((one) => one.id === id);
  if (!sample) throw new Error(`There is no such sample. These are: ${SAMPLES.map((one) => one.id).join(", ")}.`);
  return sample;
}
