# First Bad Release

An update broke something you rely on. You describe the bug in plain words, an agent turns
it into a small test, and your browser runs that test on every release of the npm package.
You see which release broke it and which one fixed it.

The model writes the test and reads the release notes. It never picks the release. Plain
code does that, and it names one only when a release passes, a release fails, and every
release gives the same answer twice.

People who maintain a package get many reports that do not reproduce. So there is a second
site for them, [Can Reproduce](maintainer). It takes the test and what every release said, runs
it all again in the maintainer's browser, and accepts the report only if the bug shows up there
too. The agents of the two sites work together, and neither has to take the other's word.

| Site | Who it is for | Where |
| --- | --- | --- |
| First Bad Release | The person who hit a bug | https://anandb71.github.io/first-bad-release/ |
| Can Reproduce | The person who maintains the package | https://can-reproduce.vercel.app/. On 31 December 2026 it is built and tested, and not online yet. |

I am building this for the
[Cognizant Open Agentic Web Challenge](https://github.com/cognizant-ai-labs/agentic-web).

## Run it

You need Node 22 or newer and a current browser. There is nothing to install.

```sh
npm start
```

This starts both sites. Open http://127.0.0.1:8080/ for First Bad Release and press one of the
two examples. They need no key. They do need the internet, because the releases come from
jsDelivr.

| Example | What you see |
| --- | --- |
| escape-string-regexp | 2.0.0 is red and all the others are green. "2.0.0 broke it. 3.0.0 fixed it." |
| pretty-bytes | 7.1.2 and everything after it is red. "7.1.2 broke it. It is still broken in 7.2.0." |

The first is a real bug. The second is a change the maintainers made on purpose, which is
why the page puts their release notes next to the verdict. A red release is a changed
answer. Whether that is a bug is for people to say.

Can Reproduce is at http://localhost:8081/ and has four sample cards. To a browser, 127.0.0.1
and localhost are two different places. So the two sites are as much strangers to each other
here as they are online.

If one of the ports is taken, use two others: `npm start -- 9000` takes 9000 and 9001.

## Pass it on

Under the verdict sits a repro card. It is a small JSON file with the package, the test, the
right answer and what every release said. It holds no verdict. Whoever opens it works the
verdict out again from the answers, and can run the whole thing again.

1. Press **Download the card**, or take one of the two cards in [`examples/`](examples).
2. Open http://127.0.0.1:8080/card.html and choose the file.
3. Press **Run it in my browser**. The page says whether the card holds up.

A card also fits in a link, after the `#`, so it never reaches a server. A link that you make
while the site runs on your computer opens only there.

## Hand it to a maintainer

Press **Have it checked there** under the card. The page shows what it will send and waits for
your yes. Then Can Reproduce runs the card again and says whether it accepts it, and why. It
refuses a card when the bug does not show up, when somebody changed the answers, when the
answer changes from run to run, and when the package cannot run in a browser. Its
[README](maintainer/README.md) has the whole list.

The agents can do the same. This is who can ask whom:

| Who asks | Whom | What for |
| --- | --- | --- |
| First Bad Release, by its button or its bug desk | Can Reproduce | To check a card |
| The card desk of Can Reproduce | First Bad Release | For what the release notes say |
| The bug desk of First Bad Release | [Already Decided](https://muratbhh222-hub.github.io/already-decided/), somebody else's site | Whether the maintainers already ruled on a behaviour |

* You are asked before anything goes out. In the chat you can choose **Always allow**, which
  holds until the page loads again.
* Each site has a closed list of the sites it may call, in its `agent-manifest.json`.
* The asked site's own code does the work, in a hidden frame from its own address, in your
  browser. The page around it cannot reach in.
* The card travels beside the chat, so no model has to copy it and none can change it. The
  decision comes back beside the chat too, in the words of Can Reproduce, next to what the
  agents make of it.
* A partner's agents run in your browser with your model and your key. The partner does not get
  the key, but a question to it costs you a few more model calls.

A decision that you got this way is for you. A maintainer should open the card on Can Reproduce
and let their own browser decide.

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

Press **Save and start** and ask: *Run the escape-string-regexp example, then have Can
Reproduce check the card.* Saving loads the page again. What you typed in the editor stays in
the tab.

The same works on Can Reproduce. Fill in the same there, and ask: *Check the sample card with
forged answers. What gave it away?*

The script knows only the examples and the sample cards. It shows that the agents, the tools
and the questions to you work together. It says nothing about how well a real model does.

**I have not tested the chat with a real key yet.** If you try it with yours:

* Use a key with a low spending limit.
* Your messages, the test and its results go to the provider you pick. The packages still
  run only in your browser.
* The key stays in the tab and is gone when you close it. The challenge's chat would save it
  where every page on the same address can read it, and all my projects on GitHub Pages share
  one address. So both sites give the chat the tab's own storage instead.
* One gap is left. If you open another project from that address in the same tab, it can read
  the key. When you are done, press **Delete setup** and close the tab.

## What can go wrong, and what cannot

Package code is code by strangers, and so is a test on a card. So:

* Every run gets a new worker in a sandboxed frame with an origin of its own. It cannot see
  the page, its storage or your key.
* The frame cannot reach the network, except to import npm packages from jsDelivr.
* A run is stopped after two seconds. A card can ask for more time, up to ten seconds.
* Opening a card runs nothing. It runs when you press the button, or when you ask the bug desk
  to run it again.
* The bug desk can put its test in the editor, run it and give the card a title without asking
  you. What you had typed can be put back.
* An issue draft opens only after you have seen all of it and said yes. It fills in GitHub's
  own form, and nothing is filed until you press the button there.
* A card goes to another site only after you said yes, and only to Can Reproduce.
* A hidden frame on the page may come from any https address. That is needed because a partner
  can ask partners of its own, which I cannot know ahead. Who is asked at all is up to each
  site's closed list and to you.

What it cannot do:

* It runs packages that work in a browser worker. A package that needs Node or a web page is
  marked as could not run, and gets no blame. One that only behaves differently without a page
  can still turn red. On 27 December 2026 I loaded the newest release
  of the 150 most downloaded npm packages this way: 115 loaded, and 107 of those have a
  function to call.
* It uses the browser builds that jsDelivr makes, with the dependency versions jsDelivr
  picked. What you install may differ.
* It goes by version number, not by date, and leaves prereleases out.
* Above 150 releases it runs a spread of them and then closes in on every change it sees. A
  bug that came and went between two of the releases it ran stays hidden.

## Tests

```sh
npm test                # 211 unit tests. No network.
npm run test:browser    # 47 tests in headless Chrome. Needs the internet.
```

All of them passed on 31 December 2026, with Node 22.11 and Chrome 157. The first takes about
two seconds and the second about 22. If Chrome is not found, set `CHROME` to its path. GitHub
answers 60 questions an hour from one address. When that is used up, the tests still pass, but
leave out what the release notes say.

| Browser tests | What they do |
| --- | --- |
| `first-bad-release.test.mjs` | Click through both examples, open, forge and rerun cards, attack the sandbox, and take the bug desk from a plain sentence to a verdict, a card and an issue draft |
| `can-reproduce.test.mjs` | Bring cards to the desk by link, text and file, get real, forged and broken ones decided, and try to talk the desk into another decision |
| `both-sites.test.mjs` | Hand cards from one site to the other on two origins, by button and by agent, with a yes, with a no and with the other site gone |
| `live-addresses.test.mjs` | Try the files as they ship at the addresses they have online. Chrome gets those pages from this folder, so the live sites are not asked. This also looks for the key from a page next door |

The chat runs with the scripted model in all of them. Every page sits behind a small proxy that
lets only jsDelivr and GitHub's API through and writes down what the browser asks for, so a
leak would show.

I also took the main path through both sites once in Firefox 157 and in WebKit 27.2, the engine
behind Safari: both examples, the handover by button and by agent, a real, a forged, a hostile
and an impossible card, an endless loop and the chat with the scripted model. Both gave the same
answers as Chrome, and in both a page next door could not read the key. WebKit could not open
https addresses on my machine, so there a script handed it the files from the web.

## The challenge's own check

It lives in the challenge's repository, so put a clone next to this one, or set `AGENTIC_WEB`
to where you have it.

```sh
git clone https://github.com/cognizant-ai-labs/agentic-web ../agentic-web
```

Each command covers both sites.

| Command | What it does | What I got on 31 December 2026 |
| --- | --- | --- |
| `npm run build -- --check` | Checks the agent files | OK, no warnings |
| `npm run check -- --scripted-only` | Runs `check_site.mjs` on a local server, with a script as the model | `Result: PASS` for both |
| `npm run check:partners` | Runs `check_partner.mjs`: can the agents of the other site ask this one? | `OK` both ways |
| `npm run check` | Like `--scripted-only`, and lets the page contact the real provider once | `Result: FAIL` on 27 December, see below |

The last one ended with "Nothing failed, but the check couldn't make its one real model
request". The network of the machine I built this on does not let the check's browser out.
The challenge's own guesthouse example ends the same way there. The organizers say
`--scripted-only` is not for judging, so I still have to run the full check on an ordinary
connection, and once more with a key.

## What is where

| Place | What it holds |
| --- | --- |
| [`site/`](site) | All of First Bad Release. It is static. A host only has to serve this folder and let other sites read it, as GitHub Pages does. |
| [`maintainer/`](maintainer) | What Can Reproduce has of its own, with [its own README](maintainer/README.md). It shares the rest with `site/`. |
| [`site/repro-card/`](site/repro-card) | The runner, the sandbox, the verdict and the card. It stands on its own and has [its own README](site/repro-card/README.md). |
| `site/app/` | The page and the card page. A few of these files serve both sites: the chat, the key, the addresses. |
| `site/first_bad_release.hocon` | The three agents. Edit this one, then run `npm run build`. |
| `site/site-actions.js` | What the bug desk can do on the page |
| `site/bridge/bridge-actions.js` | What agents on other sites can ask for: look up a package, run a test, sweep, read notes and rerun a card |
| `site/runtime/` | The challenge's chat runtime, copied unchanged |
| `examples/` | Two repro cards, made by the page |
| `tests/` | The unit tests and the browser tests |
| `tools/` | The local server, the scripted model, a small Chrome driver, and `assemble.mjs`, which puts Can Reproduce together |

`npm run build` writes the `.network.json` files, `agent-mcp.json`, `.well-known/` and two files
in `bridge/`, for both sites. They are in git because `site/` is served as it is.
`npm run maintainer` writes the folder that a host needs for Can Reproduce to
`dist/can-reproduce/`, which is not in git.

## Not done yet

* Can Reproduce is not online yet. Until it is, handing a card over from the live site ends with
  "Can Reproduce could not be reached".
* A chat with a real model, small and large, on either site.
* The challenge's full check on an ordinary connection, for either site.
* The runner as an npm package of its own.

## Licences

My code is under the [MIT licence](LICENSE). The chat runtime in `site/runtime/` belongs to
the challenge and is under the [Apache 2.0 licence](site/runtime/LICENSE.txt). The fonts,
Martian Mono and Instrument Sans, are under the SIL Open Font License, which sits next to
them in `site/fonts/`.

It has no ties to npm, jsDelivr or GitHub.
