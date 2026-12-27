// Values that travel between the sandbox, a card and the page.
//
// The sandbox can only hand over plain data. Anything JSON cannot hold arrives as a small
// marker object with one "$" key, such as {"$undefined": true} or {"$number": "NaN"}
// (see toData in harness.js). This file compares, prints and parses that data.

/** A longer answer than this, as JSON, never leaves the sandbox. harness.js has the same limit. */
export const LONGEST_ANSWER = 4000;

const WORDS = new Map([
  ["undefined", { $undefined: true }],
  ["NaN", { $number: "NaN" }],
  ["Infinity", { $number: "Infinity" }],
  ["-Infinity", { $number: "-Infinity" }],
]);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string";
const isPair = (value) => Array.isArray(value) && value.length === 2;

/** What each marker holds. Anything else with such a key is data, like {"$set": {"a": 1}}. */
const MARKERS = {
  $undefined: (held) => held === true,
  $circular: (held) => held === true,
  $number: (held) => ["NaN", "Infinity", "-Infinity"].includes(held),
  $bigint: isText,
  $date: isText,
  $regexp: isText,
  $symbol: isText,
  $function: isText,
  $error: isText,
  $set: Array.isArray,
  $map: (held) => Array.isArray(held) && held.every(isPair),
};

/** One text for equal data, whatever order the keys came in. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export const sameValue = (left, right) => canonical(left) === canonical(right);

/** The marker of a value JSON cannot hold, or null. */
function markerOf(value) {
  if (!isObject(value)) return null;
  const [key, ...more] = Object.keys(value);
  return !more.length && Object.hasOwn(MARKERS, key) && MARKERS[key](value[key]) ? key : null;
}

export const isUndefined = (value) => markerOf(value) === "$undefined";

/** Print a value the way a developer would write it. */
export function formatValue(value) {
  switch (markerOf(value)) {
    case "$undefined": return "undefined";
    case "$number": return value.$number;
    case "$bigint": return `${value.$bigint}n`;
    case "$date": return `Date ${value.$date}`;
    case "$regexp": return value.$regexp;
    case "$symbol": return value.$symbol;
    case "$function": return `function ${value.$function}`;
    case "$error": return value.$error;
    case "$circular": return "(circular)";
    case "$map": return `Map {${value.$map.map(([key, item]) => `${formatValue(key)}: ${formatValue(item)}`).join(", ")}}`;
    case "$set": return `Set {${value.$set.map(formatValue).join(", ")}}`;
    default:
  }
  if (Array.isArray(value)) return `[${value.map(formatValue).join(", ")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value).map((key) => `${JSON.stringify(key)}: ${formatValue(value[key])}`).join(", ")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Read what someone typed as the expected value. JSON is read as JSON, so true and 42 are
 * not text. Anything else is taken as text, so 1 MB works without quotes.
 */
export function parseExpected(text) {
  const trimmed = String(text ?? "").trim();
  if (WORDS.has(trimmed)) return structuredClone(WORDS.get(trimmed));
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

/** The text that parseExpected reads back as the same value. */
export function writeExpected(value) {
  for (const [word, data] of WORDS) if (sameValue(data, value)) return word;
  return JSON.stringify(value);
}

/** Name a value's type in plain words, for hints such as: text "42", not the number 42. */
export function kindOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "list";
  switch (markerOf(value)) {
    case null: break;
    case "$undefined": return "undefined";
    case "$number": return "number";
    default: return markerOf(value).slice(1);
  }
  return { string: "text", number: "number", boolean: "true or false", object: "object" }[typeof value] ?? typeof value;
}
