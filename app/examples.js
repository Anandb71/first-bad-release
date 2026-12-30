// Two bugs that run without a key. Both are real, and the releases answer for themselves.

export const EXAMPLES = [
  {
    id: "hyphen",
    label: "A bug that came and went",
    title: "An escaped hyphen breaks unicode patterns",
    package: "escape-string-regexp",
    test: "const escape = pkg.default;\nreturn new RegExp(escape('a-b'), 'u').test('a-b');",
    expect: "true",
  },
  {
    id: "bytes",
    label: "A change made on purpose",
    title: "999999 bytes no longer reads 1000 kB",
    package: "pretty-bytes",
    test: "return pkg.default(999999);",
    expect: '"1000 kB"',
  },
];
