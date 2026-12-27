# First Bad Release

An update broke something you rely on. You describe the bug in plain words, an agent turns
it into a small test, and your browser runs that test on every release of the npm package.
You see which release broke it and which one fixed it.

The model writes the test and reads the release notes. It never picks the release. Plain
code does that, and it names one only when a release passes, a release fails, and every
release gives the same answer twice.

I am building this for the
[Cognizant Open Agentic Web Challenge](https://github.com/cognizant-ai-labs/agentic-web).
This is the first working version. It runs on your own computer and is not online yet.

## Run it

You need Node 22 or newer and a current browser. There is nothing to install.

```sh
npm start
```

Open http://127.0.0.1:8080/ and press one of the two examples. They need no key. They do
need the internet, because the releases come from jsDelivr.

| Example | What you see |
| --- | --- |
| escape-string-regexp | 2.0.0 is red and all the others are green. "2.0.0 broke it. 3.0.0 fixed it." |
| pretty-bytes | 7.1.2 and everything after it is red. "7.1.2 broke it. It is still broken in 7.2.0." |

The first is a real bug. The second is a change the maintainers made on purpose, which is
why the page puts their release notes next to the verdict. A red release is a changed
answer. Whether that is a bug is for people to say.

If port 8080 is taken, use another one: `npm start -- 9000`.

## Pass it on

Under the verdict sits a repro card. It is a small JSON file with the package, the test, the
right answer and what every release said. It holds no verdict. Whoever opens it works the
verdict out again from the answers, and can run the whole thing again.

1. Press **Download the card**, or take one of the two cards in [`examples/`](examples).
2. Open http://127.0.0.1:8080/card.html and choose the file.
3. Press **Run it in my browser**. The page says whether the card holds up.

A card also fits in a link, after the `#`, so it never reaches a server. While the site runs
on your computer, such a link opens only there.

## Talk to the bug desk

The chat needs a model. To try it without a key, start the script that stands in for one:

```sh
npm run mock
```

On the page, open **AI model settings** and then **Advanced settings**, and fill in:

| Field | Value |
| --- | --- |
| API key | anything, such as `local` |
| Model | `scripted-stand-in` |
| Provider URL | `http://127.0.0.1:8181/v1` |

Press **Save and start** and ask: *Run the example on the page and tell me which release
broke it.*

The script knows only the two examples. It shows that the agents, the tools and the
questions to you work together. It says nothing about how well a real model writes a test.

**I have not tested the chat with a real key yet.** If you try it with yours:

* Use a key with a low spending limit.
* Your messages, the test and its results go to the provider you pick. The packages still
  run only in your browser.
* The chat keeps the key in your browser. On localhost it also puts it in a cookie, which
  anything else you run on localhost can read. When you are done, press **Delete setup** and
  close the tab, since the tab holds on to the key until then.

## What can go wrong, and what cannot

Package code is code by strangers, and so is a test on a card. So:

* Every run gets a new worker in a sandboxed frame with an origin of its own. It cannot see
  the page, its storage or your key.
* The frame cannot reach the network, except to import npm packages from jsDelivr.
* A test that takes longer than two seconds is stopped.
* A card runs nothing until you press the button.
* An issue draft opens only after you have seen all of it and said yes. It fills in GitHub's
  own form, and nothing is filed until you press the button there.
* The bug desk can ask one other site,
  [Already Decided](https://muratbhh222-hub.github.io/already-decided/), whether the
  maintainers already ruled on a behaviour. It asks you first, unless you once chose
  **Always allow**.

What it cannot do:

* It runs packages that work in a browser worker. A package that needs Node or a web page is
  marked as could not run, and gets no blame.
* It uses the browser builds that jsDelivr makes, with the dependency versions jsDelivr
  picked. What you install may differ.
* It goes by version number, not by date, and leaves prereleases out.
* Above 150 releases it runs a spread of them and then closes in on every change it sees. A
  bug that came and went between two of the releases it ran stays hidden.

## Tests

```sh
npm test                # 100 unit tests. No network.
npm run test:browser    # 17 tests in headless Chrome. Needs the internet.
```

All of them passed on 27 December 2026, with Node 22.11 and Chrome 157. The first takes about
a second and the second about ten. If Chrome is not found, set `CHROME` to its path.

The browser tests click through both examples, open, forge and rerun cards, attack the
sandbox, and take the bug desk from a plain sentence to a verdict with the scripted model.
Every page sits behind a small proxy that lets only jsDelivr and GitHub's API through and
writes down what the browser asks for, so a leak would show.

## The challenge's own check

It lives in the challenge's repository, so put a clone next to this one, or set `AGENTIC_WEB`
to where you have it.

```sh
git clone https://github.com/cognizant-ai-labs/agentic-web ../agentic-web
```

| Command | What it does | What I got on 27 December 2026 |
| --- | --- | --- |
| `npm run build -- --check` | Checks the agent files | OK, no warnings |
| `npm run check -- --scripted-only` | Runs `check_site.mjs` on a local server, with a script as the model | `Result: PASS` |
| `npm run check` | The same, and lets the page contact the real provider once | `Result: FAIL`, see below |

The last one ended with "Nothing failed, but the check couldn't make its one real model
request". The network of the machine I built this on does not let the check's browser out.
The challenge's own guesthouse example ends the same way there. The organizers say
`--scripted-only` is not for judging, so I still have to run the full check on an ordinary
connection, and once more with a key.

## What is where

| Place | What it holds |
| --- | --- |
| [`site/`](site) | The whole site. It is static. A host only has to serve this folder and let other sites read it, as GitHub Pages does. |
| [`site/repro-card/`](site/repro-card) | The runner, the sandbox, the verdict and the card. It stands on its own and has [its own README](site/repro-card/README.md). |
| `site/app/` | The page and the card page |
| `site/first_bad_release.hocon` | The two agents. Edit this one, then run `npm run build`. |
| `site/site-actions.js` | What the bug desk can do on the page |
| `site/bridge/bridge-actions.js` | What agents on other sites can ask for: look up a package, run a test, sweep, read notes and rerun a card |
| `site/runtime/` | The challenge's chat runtime, copied unchanged |
| `examples/` | Two repro cards, made by the page |
| `tests/` | The unit tests and the browser tests |
| `tools/` | The local server, the scripted model and a small Chrome driver |

`npm run build` writes `first_bad_release.network.json`, `agent-mcp.json`, `.well-known/` and
two files in `bridge/`. They are in git because the site is served straight from this folder.

## Not done yet

* A public address.
* A chat with a real model, small and large.
* The runner as an npm package of its own.
* A second site, for a maintainer, that takes a card and accepts it only if the bug shows up.

## Licences

My code is under the [MIT licence](LICENSE). The chat runtime in `site/runtime/` belongs to
the challenge and is under the [Apache 2.0 licence](site/runtime/LICENSE.txt). The fonts,
Martian Mono and Instrument Sans, are under the SIL Open Font License, which sits next to
them in `site/fonts/`.

It has no ties to npm, jsDelivr or GitHub.
