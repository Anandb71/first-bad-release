// Points at what a person should look at before they trust a test.
//
// A test is code by a stranger. One that finds out which release it runs on can fail on
// purpose in just that release, and it does so again in every rerun. No rerun can show that.
// A search for a few words cannot either, but it finds the plain cases.

const TELLTALES = [
  ["a version number", /\b\d+\.\d+\.\d+\b/],
  ["version", /\bversion\b/i],
  ["stack", /\bstack\b/],
  ["performance", /\bperformance\b|\bgetEntries/],
  ["the source text of a function", /\btoString\b|\bString\(\s*pkg(?:\.[\w$]+)*\s*\)|\$\{\s*pkg(?:\.[\w$]+)*\s*\}/],
  ["import", /\bimport\b/],
  ["code hidden in text", /\beval\b|\bFunction\b|\bconstructor\b|\batob\b|\\x[0-9a-f]{2}|\\u[0-9a-f{]/i],
];

/** What a test speaks of that could tell it which release it runs on. */
export const telltales = (test) => TELLTALES.filter(([, pattern]) => pattern.test(test)).map(([name]) => name);
