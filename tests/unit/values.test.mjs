import assert from "node:assert/strict";
import { test } from "node:test";
import { canonical, formatValue, kindOf, parseExpected, sameValue, writeExpected } from "../../site/repro-card/values.js";

test("equal data is equal whatever order the keys came in", () => {
  assert.ok(sameValue({ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 }));
  assert.ok(!sameValue([1, 2], [2, 1]));
  assert.ok(!sameValue(1, "1"));
  assert.ok(!sameValue({ $undefined: true }, null));
  assert.equal(canonical({ b: 1, a: "x" }), '{"a":"x","b":1}');
});

test("reads what people type as the expected value", () => {
  const cases = [["true", true], ["42", 42], ["1 MB", "1 MB"], ['"42"', "42"], ["[1, 2]", [1, 2]], ["null", null], [" 1000 kB ", "1000 kB"],
    ["undefined", { $undefined: true }], ["NaN", { $number: "NaN" }], ["-Infinity", { $number: "-Infinity" }], ["", ""]];
  for (const [typed, expected] of cases) assert.deepEqual(parseExpected(typed), expected, typed);
});

test("writes a value so that it reads back the same", () => {
  for (const value of [true, 42, "42", "1 MB", "", null, [1, "a"], { a: { b: 1 } }, { $undefined: true }, { $number: "NaN" }]) {
    assert.deepEqual(parseExpected(writeExpected(value)), value, writeExpected(value));
  }
});

test("prints values the way a developer writes them", () => {
  assert.equal(formatValue("1 MB"), '"1 MB"');
  assert.equal(formatValue({ $undefined: true }), "undefined");
  assert.equal(formatValue({ $bigint: "10" }), "10n");
  assert.equal(formatValue({ a: [1, { $number: "NaN" }] }), '{"a": [1, NaN]}');
  assert.equal(formatValue({ $map: [[1, "a"]] }), 'Map {1: "a"}');
  assert.equal(formatValue({ $set: [1, 2] }), "Set {1, 2}");
  assert.equal(formatValue({ $price: 1, name: "x" }), '{"$price": 1, "name": "x"}');
});

test("takes an object with a key like $set for what it is", () => {
  const cases = [[{ $set: { "a.b": 1 } }, '{"$set": {"a.b": 1}}'], [{ $map: { input: "$items" } }, '{"$map": {"input": "$items"}}'], [{ $map: [1] }, '{"$map": [1]}'],
    [{ $undefined: false }, '{"$undefined": false}'], [{ $number: "7" }, '{"$number": "7"}'], [{ $date: 1 }, '{"$date": 1}'], [{ $inc: 1 }, '{"$inc": 1}'], [{ constructor: 1 }, '{"constructor": 1}']];
  for (const [value, printed] of cases) {
    assert.equal(formatValue(value), printed);
    assert.equal(kindOf(value), "object");
    assert.deepEqual(parseExpected(writeExpected(value)), value);
  }
});

test("names the kind of a value for hints", () => {
  const cases = [["42", "text"], [42, "number"], [true, "true or false"], [null, "null"], [[1], "list"], [{}, "object"], [{ $undefined: true }, "undefined"], [{ $number: "NaN" }, "number"], [{ $date: "x" }, "date"]];
  for (const [value, kind] of cases) assert.equal(kindOf(value), kind);
});
