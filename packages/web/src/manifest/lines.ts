export const lineStart = (source: string, at: number) => source.slice(0, at).lastIndexOf("\n") + 1;

/** Where the line after the one `at` is on starts, or the end of a text whose last line it is. */
export function lineEnd(source: string, at: number) {
  const feed = source.indexOf("\n", at);
  return feed === -1 ? source.length : feed + 1;
}

/** How many spaces the line `at` is on starts with. */
export const indentAt = (source: string, at: number) =>
  /^ */.exec(source.slice(lineStart(source, at)))?.[0].length ?? 0;

/** Take out the lines from the one `start` is on to the one `end` is on; a text without a final line break keeps none. */
export function withoutLines(source: string, start: number, end: number) {
  const before = source.slice(0, lineStart(source, start));
  const after = lineEnd(source, end);
  const unended = after === source.length && !source.endsWith("\n");
  return (unended ? before.replace(/\r?\n$/, "") : before) + source.slice(after);
}

/** The line break of a text, which its first line ends in. */
export const lineBreakOf = (source: string) => /\r?\n/.exec(source)?.[0] ?? "\n";

/** Put `line` in at the line that starts `at`, or after a last line without a line break, then without one itself. */
export function withLine(source: string, at: number, line: string) {
  const lineBreak = lineBreakOf(source);
  const before = source.slice(0, at);
  return before + (before.endsWith("\n") ? line + lineBreak : lineBreak + line) + source.slice(at);
}
