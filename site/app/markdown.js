// Puts text by strangers into Markdown that a person is about to post.

/** A row of backticks longer than any in a text, so the text cannot end the code around it. */
export const fenceFor = (text, shortest) => "`".repeat(Math.max(shortest, ...Array.from(text.matchAll(/`+/g), ([row]) => row.length + 1)));

/** Text as code, where GitHub reads no markup and notifies nobody. */
export function code(text) {
  const line = String(text).replace(/\s*\n\s*/g, " ");
  const shown = line.length > 200 ? `${line.slice(0, 200)}…` : line;
  const fence = fenceFor(shown, 1);
  // Markdown takes away one space on each side, so an answer that starts with one needs two.
  const edge = /^[ `]|[ `]$/.test(shown) ? " " : "";
  return `${fence}${edge}${shown}${edge}${fence}`;
}
