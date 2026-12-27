import assert from "node:assert/strict";
import { test } from "node:test";
import { Bench, cardFrom, inRanges, isLocalAddress, mainRanges, openCard, reportSweep, tellReplay, typeHint } from "../../site/app/bench.js";
import { writeCard } from "../../site/repro-card/card.js";
import { patch, pretendNpm, PretendRunner, pretendWeb, value, versions } from "./support.mjs";

const BUG = { package: "thing", title: "It says no", test: "return pkg.default();", expect: "true" };

/** A bench on which thing breaks in 1.0.4 and is fixed in 1.0.7, unless told otherwise. */
const benchWith = (answer = (version) => value(patch(version) < 4 || patch(version) > 6)) => {
  const runner = new PretendRunner(answer);
  return { runner, bench: new Bench({ runner }) };
};

test("sweeps a package and reports it in the few lines an agent needs", async () => {
  pretendNpm();
  const sweep = await benchWith().bench.sweep(BUG);
  const report = reportSweep(sweep);
  assert.equal(report.verdict, "1.0.4 broke it. 1.0.7 fixed it.");
  assert.deepEqual([report.firstBad, report.lastGood, report.fixedIn, report.stillBad], ["1.0.4", "1.0.3", "1.0.7", false]);
  assert.deepEqual(report.releases, [
    { releases: "1.0.0 to 1.0.3", ran: 4, result: "passes", says: "gave true" },
    { releases: "1.0.4 to 1.0.6", ran: 3, result: "fails", says: "gave false" },
    { releases: "1.0.7 to 1.0.9", ran: 3, result: "passes", says: "gave true" },
  ]);
});

test("runs only the releases asked for", async () => {
  pretendNpm();
  const { bench, runner } = benchWith();
  const { versions: ran } = await bench.sweep({ ...BUG, from: "1.0.2", to: "v1.0.5" });
  assert.deepEqual(ran, ["1.0.2", "1.0.3", "1.0.4", "1.0.5"]);
  assert.equal(runner.runs.length, 8);
});

test("says in plain words why a sweep cannot start", async () => {
  pretendNpm();
  const { bench, runner } = benchWith();
  const refused = [
    [{ ...BUG, package: "" }, /Name an npm package/],
    [{ ...BUG, package: "no such/package" }, /not an npm package name/],
    [{ ...BUG, package: "nothing" }, /npm has no package called "nothing"/],
    [{ ...BUG, expect: " " }, /what the right answer is/],
    [{ ...BUG, expect: "x".repeat(4001) }, /right answer is 4001 characters long\. The limit is 4000/],
    [{ ...BUG, from: "latest" }, /"latest" is not a version/],
    [{ ...BUG, from: "1.0.5", to: "1.0.2" }, /1\.0\.5 comes after 1\.0\.2/],
    [{ ...BUG, from: "1.0.9" }, /Only 1\.0\.9 is left to run/],
    [{ ...BUG, from: "2.0.0" }, /No release falls between/],
  ];
  for (const [bug, reason] of refused) await assert.rejects(bench.sweep(bug), reason);
  assert.equal(runner.runs.length, 0);
});

test("says when a sweep starts, with all there is to know by then", async () => {
  pretendNpm(["1.0.0", "1.0.1", "2.0.0-beta.1", "1.0.2"]);
  const started = [];
  const { bench } = benchWith(() => value(true));
  await bench.sweep({ ...BUG, to: "1.0.1" }, { onStart: (start) => started.push(start) });
  assert.deepEqual(started, [{ bug: { ...BUG, to: "1.0.1" }, expected: true, versions: ["1.0.0", "1.0.1"], latest: "1.0.2", prereleases: 1 }]);
});

test("can be stopped while the list of releases is still on its way", async () => {
  globalThis.fetch = () => new Promise(() => {});
  const { bench } = benchWith();
  const card = JSON.stringify({ format: "repro-card/1", title: "x", package: "thing", test: "return 1;", expect: 1, answers: { "1.0.0": { value: 1 } } });
  for (const work of [(options) => bench.sweep(BUG, options), (options) => bench.replay(card, options), (options) => bench.runCase(BUG, options), (options) => bench.listReleases(BUG, options)]) {
    const stop = new AbortController();
    const started = work({ signal: stop.signal, onStart: () => assert.fail("it started") });
    setTimeout(() => stop.abort(), 5);
    await assert.rejects(started, { name: "AbortError" });
  }
});

test("asks for the releases once, and again after a failure", async () => {
  const asked = pretendWeb({});
  const { bench } = benchWith();
  await assert.rejects(bench.releasesOf("thing"));
  await assert.rejects(bench.releasesOf("thing"));
  assert.equal(asked.length, 2);
  const again = pretendNpm();
  await bench.releasesOf("thing");
  await bench.releasesOf(" thing ");
  assert.equal(again.length, 1);
});

test("tries a test on the newest release, or on the one named", async () => {
  pretendNpm();
  const { bench } = benchWith();
  const newest = await bench.runCase(BUG);
  assert.deepEqual([newest.version, newest.state], ["1.0.9", "pass"]);
  const older = await bench.runCase({ ...BUG, version: "1.0.5" });
  assert.deepEqual([older.version, older.state, older.says], ["1.0.5", "fail", "gave false"]);
});

test("tells an agent what a package offers", async () => {
  pretendNpm();
  const { exports, problem, usage, repository, latest } = await benchWith().bench.listReleases({ package: "thing" });
  assert.deepEqual([exports[0].name, problem, usage, repository, latest], ["default", "", "thing('a');", "maker/thing", "1.0.9"]);
  const { runner, bench } = benchWith();
  runner.exports = async () => { throw new Error("needs process, which a browser worker does not have"); };
  const unknown = await bench.listReleases({ package: "thing" });
  assert.deepEqual([unknown.exports, unknown.problem], [[], "needs process, which a browser worker does not have"]);
});

test("notices the right text in the wrong type", () => {
  assert.equal(typeHint(42, value("42")), "The test expects number, and the package gives text.");
  assert.equal(typeHint(42, value(43)), "");
  assert.equal(typeHint("42", value(41)), "");
  assert.equal(typeHint(42, { kind: "threw", name: "Error", message: "Error: 42" }), "");
});

const result = (version, state, says) => ({ version, state, says });

test("joins neighbours with the same answer, also across releases that were left out", () => {
  assert.deepEqual(inRanges([result("1.0.0", "pass", "gave 1"), result("1.0.1", "pass", "gave 1"), result("1.0.2", "not-run", "was not run"), result("1.0.3", "pass", "gave 1"), result("1.0.4", "skip", "could not be loaded. Gone.")]), [
    { releases: "1.0.0 to 1.0.3", ran: 3, result: "passes", says: "gave 1" },
    { releases: "1.0.4", ran: 1, result: "could not run", says: "could not be loaded. Gone." },
  ]);
});

test("keeps both sides of every change when there are too many ranges", () => {
  // Every release says something else, and two of them fail.
  const results = versions(100).map((version, index) => result(version, [50, 80].includes(index) ? "fail" : "pass", `gave ${index}`));
  const { ranges, cut } = mainRanges(results, 10);
  assert.deepEqual([ranges.length, cut], [10, 90]);
  const kept = ranges.map((range) => range.releases);
  for (const index of [0, 49, 50, 51, 79, 80, 81, 99]) assert.ok(kept.includes(`1.0.${index}`), `1.0.${index}`);
  assert.deepEqual(kept, [...kept].sort((left, right) => patch(left) - patch(right)));
  assert.equal(mainRanges(results, 100).cut, 0);
});

test("a report fits into what an agent can be given, and still shows the break", async () => {
  pretendNpm(versions(140));
  const { bench } = benchWith((version) => value(patch(version) < 100 ? `${version} ${"good ".repeat(700)}` : `${version} ${"bad ".repeat(900)}`));
  const report = reportSweep(await bench.sweep({ ...BUG, test: `/*${"x".repeat(7900)}*/`, expect: "y".repeat(3900) }));
  assert.ok(new TextEncoder().encode(JSON.stringify(report)).length < 40000);
  assert.deepEqual([report.releases.length, report.rangesLeftOut], [40, 100]);
});

test("knows a link that opens on this computer only", () => {
  for (const link of ["http://127.0.0.1:8080/card.html", "http://localhost:3000/", "http://site.localhost/", "http://[::1]:8080/", "file:///site/card.html"]) assert.equal(isLocalAddress(link), true, link);
  for (const link of ["https://example.github.io/", "https://localhost.example.com/", "https://127.example.com/"]) assert.equal(isLocalAddress(link), false, link);
});

test("replays a card from its file, with the time limit on it, and confirms it", async () => {
  pretendNpm();
  const first = benchWith();
  const { card } = await cardFrom(await first.bench.sweep(BUG));
  const { bench, runner } = benchWith();
  const replay = await bench.replay(writeCard({ ...card, limitMs: 700, runs: 9 }));
  assert.equal(replay.comparison.status, "confirmed");
  assert.deepEqual([runner.limitMs, runner.runs.length], [700, 20], "each of the 10 releases runs twice");
  assert.deepEqual(tellReplay(replay), { headline: "Confirmed.", detail: "All 10 releases that ran gave the same result as on the card." });
});

test("replays a card from its link, and lists what came out since", async () => {
  pretendNpm(versions(8));
  const { link } = await cardFrom(await benchWith().bench.sweep(BUG));
  pretendNpm(versions(9));
  const replay = await benchWith().bench.replay(link);
  assert.deepEqual(replay.comparison.added, [{ version: "1.0.8", state: "pass" }]);
  assert.match(tellReplay(replay).detail, /1\.0\.8 is not on the card\. It passes\.$/);
});

test("a card that does not match says which releases changed sides", async () => {
  pretendNpm();
  const { card } = await cardFrom(await benchWith().bench.sweep(BUG));
  const replay = await benchWith((version) => value(patch(version) !== 4)).bench.replay(writeCard(card));
  assert.equal(replay.comparison.status, "differs");
  assert.deepEqual(tellReplay(replay), { headline: "This card does not match what I see.", detail: "These releases changed sides: 1.0.5, 1.0.6." });
});

test("a card that blames the wrong release is not confirmed, even when all it says is true", async () => {
  pretendNpm();
  const { card } = await cardFrom(await benchWith((version) => value(patch(version) < 4)).bench.sweep(BUG));
  // The card leaves out 1.0.4 and 1.0.5, and so it points at 1.0.6.
  delete card.answers["1.0.4"];
  delete card.answers["1.0.5"];
  const replay = await benchWith((version) => value(patch(version) < 4)).bench.replay(writeCard(card));
  assert.deepEqual(tellReplay(replay), {
    headline: "This card does not match what I see.",
    detail: "The card says: 1.0.6 broke it. It is still broken in 1.0.9. Here it comes out as: 1.0.4 broke it. It is still broken in 1.0.9. 2 releases are not on the card. With them, the verdict is: 1.0.4 broke it. It is still broken in 1.0.9.",
  });
});

test("reruns the same releases as the card when there are too many to run them all", async () => {
  const breaks = (version) => value(patch(version) < 611);
  pretendNpm(versions(900));
  const sweep = await benchWith(breaks).bench.sweep(BUG);
  const { card } = await cardFrom(sweep);
  const ran = Object.values(card.answers).filter(Boolean).length;
  assert.ok(ran < 100);
  // Since then 200 more came out, so a fresh pick would fall on other releases.
  pretendNpm(versions(1100));
  const replay = await benchWith(breaks).bench.replay(writeCard(card));
  assert.deepEqual([replay.comparison.status, replay.comparison.agree, replay.comparison.unsure], ["confirmed", ran, []]);
  assert.deepEqual(replay.comparison.added, [{ version: "1.0.1099", state: "fail" }]);
});

test("a card made from some releases is replayed from the same place on", async () => {
  pretendNpm();
  const { card } = await cardFrom(await benchWith().bench.sweep({ ...BUG, from: "1.0.3" }));
  const { bench, runner } = benchWith();
  await bench.replay(writeCard(card));
  assert.ok(!runner.runs.includes("1.0.2") && runner.runs.includes("1.0.3"));
});

test("opens a card from a link, from its text and from nothing with a reason", async () => {
  pretendNpm();
  const { card, link } = await cardFrom(await benchWith().bench.sweep(BUG));
  for (const input of [link, `  ${link}\n`, link.split("#card=")[1], writeCard(card)]) assert.equal((await openCard(input)).card.title, "It says no");
  await assert.rejects(openCard(""), /Give me a card/);
  await assert.rejects(openCard("https://example.com/"), /cut off/);
});
