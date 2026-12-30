# repro-card

One test, every release of an npm package, run in a browser. It says which release broke
the test and which one fixed it, and packs the result into a small file or link that anyone
can open and run again.

It has no dependencies and no build step. It is part of First Bad Release and is not
published on npm yet.

```js
import { ReproRunner } from "./runner.js";
import { fetchReleases } from "./releases.js";
import { tell } from "./verdict.js";

const { versions } = await fetchReleases("escape-string-regexp");
const runner = new ReproRunner();
const { results, verdict } = await runner.sweep({
  package: "escape-string-regexp",
  versions,
  test: "return new RegExp(pkg.default('a-b'), 'u').test('a-b');",
  expect: true,
});
tell(verdict).headline; // "2.0.0 broke it. 3.0.0 fixed it."
```

## The test

A test is the body of an async function. `pkg` is the package. `pkg.default` is the default
export, or all of `module.exports`, and `pkg.name` is a named export. The test returns a
value, and a release passes when that value equals `expect`.

Take what you need from `pkg` by name. A release without that export is then skipped, and not
counted as broken.

## The files

| File | What it does |
| --- | --- |
| `releases.js` | Lists the releases of a package, from jsDelivr, in version order |
| `plan.js` | Picks what to run next. Up to 150 releases it runs them all, above that it bisects |
| `runner.js` | Runs a test on one release, or sweeps all of them, twice each |
| `sandbox.html` | The frame package code runs in, with a policy that blocks the network |
| `harness.js` | The code inside each worker, next to the package and the test |
| `verdict.js` | Decides, in plain code, and says the verdict in plain words |
| `values.js` | Compares, prints and parses the answers |
| `card.js` | Makes, checks, packs and compares cards |

## A card

A card is JSON in the format `repro-card/1`:

```json
{
  "format": "repro-card/1",
  "title": "An escaped hyphen breaks unicode patterns",
  "package": "escape-string-regexp",
  "test": "return new RegExp(pkg.default('a-b'), 'u').test('a-b');",
  "expect": true,
  "made": "2026-12-27T10:00:00.000Z",
  "runs": 2,
  "limitMs": 2000,
  "answers": {
    "1.0.5": { "value": true },
    "2.0.0": { "threw": "SyntaxError", "message": "SyntaxError: Invalid regular expression" },
    "3.0.0": { "value": true }
  }
}
```

It holds what each release answered, and no verdict. Whoever opens it works the verdict out
again from the answers, so a card cannot claim something its answers do not show. An answer
is one of `value`, `threw`, `timeoutMs`, `missing` (the release has no such export), `needs`
(it wants something only a page or Node has), `notLoaded`, or `null` for a release that was
not run. What JSON cannot hold is written as `{"$undefined": true}`, `{"$number": "NaN"}`
and so on.

`runs` says how often each release ran, and `limitMs` how long one run could take. A rerun
keeps to that limit, within 0.1 to 10 seconds, and always runs each release twice.

In a link, the card is compressed and sits after the `#`, which browsers never send to a
server. It ends with a checksum, so a link that lost or changed a letter is refused.

## Serving it

Keep `sandbox.html` a file of its own, next to `runner.js`. The page around it needs
`frame-src 'self'` and `connect-src https://data.jsdelivr.com https://cdn.jsdelivr.net` when
it sets a policy. Never add `allow-same-origin` to the frame: package code would then share
the site's origin and storage. `sandbox.html` does nothing in such a frame.
