// Which releases to run next.
//
// Most packages have few enough releases to run every one. A package with hundreds is
// bisected instead: a spread of releases first, then the middle of every gap where the
// answer changed, until each change sits between two neighbours.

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
  const picks = new Set();
  let last = -1;
  versions.forEach((version, index) => {
    const result = results.get(version);
    // A release that could not run says nothing, so the gap stretches across it.
    if (!result || result.state === "skip") return;
    if (last >= 0 && results.get(versions[last]).state !== result.state) {
      const gap = versions.slice(last + 1, index).filter((between) => !results.has(between));
      if (gap.length) picks.add(gap[Math.floor(gap.length / 2)]);
    }
    last = index;
  });
  return [...picks];
}

/** Evenly spaced items, always with the first and the last. */
function spread(items, count) {
  const step = (items.length - 1) / (count - 1);
  return [...new Set(Array.from({ length: count }, (_, i) => items[Math.round(i * step)]))];
}
