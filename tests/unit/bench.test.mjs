import assert from "node:assert/strict";
import { test } from "node:test";
import { Bench, cardFrom, inRanges, openCard, reportSweep, tellReplay, typeHint } from "../../site/app/bench.js";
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
    { releases: "1.0.0 to 1.0.3", count: 4, result: "passes", says: "gave true" },
    { releases: "1.0.4 to 1.0.6", count: 3, result: "fails", says: "gave false" },
    { releases: "1.0.7 to 1.0.9", count: 3, result: "passes", says: "gave true" },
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
    [{ ...BUG, from: "latest" }, /"latest" is not a version/],
    [{ ...BUG, from: "1.0.5", to: "1.0.2" }, /1\.0\.5 comes after 1\.0\.2/],
    [{ ...BUG, from: "1.0.9" }, /Only 1\.0\.9 is left to run/],
    [{ ...BUG, from: "2.0.0" }, /No release falls between/],
  ];
  for (const [bug, reason] of refused) await assert.rejects(bench.sweep(bug), reason);
  assert.equal(runner.runs.length, 0);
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
  const { exports, usage, repository, latest } = await benchWith().bench.listReleases({ package: "thing" });
  assert.deepEqual([exports[0].name, usage, repository, latest], ["default", "thing('a');", "maker/thing", "1.0.9"]);
});

test("notices the right text in the wrong type", () => {
  assert.equal(typeHint(42, value("42")), "The test expects number, and the package gives text.");
  assert.equal(typeHint(42, value(43)), "");
  assert.equal(typeHint("42", value(41)), "");
  assert.equal(typeHint(42, { kind: "threw", name: "Error", message: "Error: 42" }), "");
});

test("joins neighbours with the same answer, and keeps left out releases quiet", () => {
  const result = (version, state, says) => ({ version, state, says });
  assert.deepEqual(inRanges([result("1.0.0", "pass", "gave 1"), result("1.0.1", "pass", "gave 1"), result("1.0.2", "not-run", "was not run"), result("1.0.3", "skip", "could not be loaded. Gone.")]), [
    { releases: "1.0.0 to 1.0.1", count: 2, result: "passes", says: "gave 1" },
    { releases: "1.0.2", count: 1, result: "was not run" },
    { releases: "1.0.3", count: 1, result: "could not run", says: "could not be loaded. Gone." },
  ]);
});

test("replays a card from its file, with the time limit on it, and confirms it", async () => {
  pretendNpm();
  const first = benchWith();
  const { card } = await cardFrom(await first.bench.sweep(BUG));
  const { bench, runner } = benchWith();
  const replay = await bench.replay(writeCard({ ...card, limitMs: 700 }));
  assert.equal(replay.comparison.status, "confirmed");
  assert.equal(runner.limitMs, 700);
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
