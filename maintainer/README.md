# Can Reproduce

A desk for people who maintain npm packages. It takes a bug report as a repro card, runs the
card's test again on every release in your browser, and accepts it only if the bug shows up.

The cards come from [First Bad Release](../README.md), the site for the person who hit the
bug. A card holds the package, a small test, the right answer and what every release said. It
holds no verdict. So nobody has to take the word of the reporter, or of the reporter's agent.
This desk runs the test and works the verdict out again. A model can explain the decision. It
cannot make it or change it.

It will live at https://can-reproduce.vercel.app/. On 31 December 2026 it is built and tested,
and not online yet.

## Try it

You need Node 22 or newer and a current browser. Run this in the folder above:

```sh
npm start
```

Open http://localhost:8081/ and press one of the four samples. They need no key. They do need
the internet, because the releases come from jsDelivr.

| Sample | What you see |
| --- | --- |
| One that holds up | Accepted. "The bug shows up here too." |
| One with forged answers | Refused. "2.0.0 passes on the card and fails here. 5.0.0 fails on the card and passes here." |
| One that does not reproduce | Refused. "The bug does not show up here." |
| One that cannot run here | Refused. "This card cannot run here." It adds that this says nothing against the report. |

The first card is real. The other three are made up, and the page says so.

## How it decides

The rule is plain code, in [`app/decide.js`](app/decide.js). The desk runs the releases on the
card and the ones that came out since, twice each. It accepts the card when all of this is
true of the releases it can compare:

* One passes and one fails, here and on the card.
* None gives another answer than the card says.
* None changes its answer from one run to the next.

Everything else goes back with a reason, in words for people and with a short name for agents:

| Reason | What it means |
| --- | --- |
| `does-not-reproduce` | The card says a release fails, and here every one of them passes. |
| `answers-differ` | Some releases give another answer than the card says. Somebody may have changed the card, or the package behaves differently where it was made. The desk cannot tell which. |
| `flaky` | A release gave two different answers to the same test. |
| `never-passed` | No release on the card passes, so nothing shows that the test can. A person has to read it. |
| `shows-no-bug` | The answers on the card do not add up to a bug, such as when no release fails. |
| `cannot-run` | No release on the card gives an answer here, such as when the package needs Node or a web page. That is no fault of the report. |
| `cannot-compare` | The releases that matter could not run here, or could not where the card was made. |
| `broken-test` | The test cannot be read as JavaScript. |
| `not-on-npm` | npm has no such package, or none of the releases on the card any more. |
| `other-package` | This desk takes no cards about that package. |
| `unreadable` | It is no card, or a link that was cut off. |

Without a connection it decides nothing and says so.

**Accepted means that the test gives the same answers here as it did for the reporter.** It
does not say that the change is a bug, or that the test is fair. Read the test before you act
on it.

## How a card gets here

| Way | What happens |
| --- | --- |
| You bring it | Paste its link or what is in its file, or choose the file. This needs no key. |
| A button on First Bad Release | Under a verdict there is **Have it checked there**. The visitor sees what is sent and says yes. This needs no key either. |
| The agent on First Bad Release | It hands the card over after the visitor says yes in the chat. |
| The agent of any other site | It names `https://can-reproduce.vercel.app/can_reproduce` as a partner. Every site may ask. |

An agent hands over the card as private context under `repro_card`, packed as in its link, so
no model has to copy it. The card's link or its JSON in the request works too. The decision
comes back in the answer. It also comes back as private context under `desk_decision`, in this
site's own words, past every model.

In the last three ways this site's own code checks the card, in a hidden frame in the browser
of whoever sent it. The page around the frame cannot reach in. It can still tell its visitor
what it likes. So when a reporter writes that this desk accepted their card, open the card
here yourself. The decision that counts is the one your own browser makes.

There is no server and no inbox. Nobody is told about a card that was checked here, and
nothing is kept. To get a card to a maintainer, put its link in the issue. The page writes a
reply for the reporter, and you paste it yourself.

The card desk, this site's agent, can ask one other site: First Bad Release, for the release
notes. It asks you first.

## Run a desk of your own

1. Name your packages in [`app/policy.js`](app/policy.js). An empty list takes cards about any
   package.
2. Run `npm run maintainer` in the folder above. It writes the whole site to
   `dist/can-reproduce/`.
3. Put that folder on any static host that lets other sites read it. It works at any address.
   On GitHub Pages, add an empty file called `.nojekyll`.
4. Ask for a card in your issue template, and say where people can make one:
   https://anandb71.github.io/first-bad-release/.

To change the name too, edit `index.html`, `can_reproduce.hocon`, `agent-manifest.json` and
`../site/app/sites.js`, and run `npm run build` before step 2.

## Put this one online

It goes to Vercel, where every project gets an origin of its own. Do this in the folder above,
signed in to Vercel:

```sh
npm run maintainer
vercel project add can-reproduce
vercel deploy --cwd dist/can-reproduce --project can-reproduce --prod
```

Then open https://can-reproduce.vercel.app/ and press the first sample. Publish `site/` only
after that, because First Bad Release now links to this address. If the name turns out to be
taken, change the address in `site/app/sites.js`, `site/agent-manifest.json`,
`site/first_bad_release.hocon` and `site/index.html`, and run `npm run build` and `npm test`.
The tests check that all of these agree.

## What it cannot do

* It runs the test again with the same code that made the card. That catches a false claim. It
  does not catch a mistake in that code.
* A test that finds out which release it runs on can fail there on purpose, and it does so in
  every rerun. The page searches the test for a few words that hint at that. It does not find
  every trick.
* It only runs packages that work in a browser worker, without Node and without a page.
* Above 150 releases it runs the ones on the card and the newest, and then closes in on every
  change it sees. The others are left out.
* It takes a card's title, test and answers from a stranger. They are shown as text and run in
  a sandbox, and the agent that talks to you never sees the title or the test. A second agent
  reads the test when you ask about it, and a model can be fooled by what it reads.
* The chat has not been tried with a real model yet, only with a script that stands in for one.

## What is where

This folder holds only what is this site's own. The sandbox, the verdict, the chat's runtime
and the fonts are in [`../site/`](../site), where First Bad Release uses them too, and
`npm run maintainer` copies them over. So there is one copy to look after, and the finished
site never loads code from the site whose claims it checks.

| Place | What it holds |
| --- | --- |
| `app/decide.js` | The rule: which card is accepted, and the reason for every other one |
| `app/policy.js` | Which packages this desk takes cards about |
| `app/check-card.js` | Runs a card again and decides. The page and the other sites' agents both use it |
| `app/desk.js`, `app/desk-view.js`, `app/lanes.js` | The desk on the page and how it looks |
| `app/look-closer.js` | The words in a test that need a closer look |
| `app/reply.js` | The reply for the reporter |
| `app/samples.js` | The four sample cards |
| `site-actions.js` | What this site's own agents can do on the page |
| `bridge/bridge-actions.js` | What the agents of other sites can ask for |
| `can_reproduce.hocon` | The two agents. Edit this one, then run `npm run build` |
| `vercel.json` | The headers for Vercel |

`npm run build` writes `can_reproduce.network.json`, `agent-mcp.json`, `.well-known/` and two
files in `bridge/`.
