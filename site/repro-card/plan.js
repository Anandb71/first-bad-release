// Which releases to run next.
//
// Most packages have few enough releases to run every one. A package with hundreds is
// bisected instead: a spread of releases first, then the middle of every gap between two
// that did not come out the same, until each change sits between two neighbours.
//
// A release that could not run counts as one more way to come out. Good releases are easy to
// miss when they sit right between "has no such export yet" and "broken".

export const RUN_ALL_UP_TO = 150;

/**
 * Pick the next releases to run.
 *
 * versions: every release, oldest first.
 * results: a Map of what has run so far, version to {state}.
 *
 * Gives [] when there is nothing left to learn.
 */
export function nextToRun(versions, results, runAllUpTo = RUN_ALL_UP_TO) {
  if (versions.length <= runAllUpTo) return versions.filter((version) => !results.has(version));
  if (!results.size) return spread(versions, Math.max(2, Math.floor(runAllUpTo / 2)));
  const picks = [];
  let last = -1;
  versions.forEach((version, index) => {
    if (!results.has(version)) return;
    const gap = index - last - 1;
    if (last >= 0 && gap && results.get(versions[last]).state !== results.get(version).state) picks.push(versions[last + 1 + Math.floor(gap / 2)]);
    last = index;
  });
  return picks;
}

/** Evenly spaced items, always with the first and the last. */
function spread(items, count) {
  const step = (items.length - 1) / (count - 1);
  return [...new Set(Array.from({ length: count }, (_, i) => items[Math.round(i * step)]))];
}
