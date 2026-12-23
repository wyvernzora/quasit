import { isNode, LineCounter, parseDocument } from "yaml";

/** One problem, in a file named by its path from the workspace root, at a position counted from 1 when it has one. */
export interface Diagnostic {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  readonly code: string;
  readonly message: string;
}

/** Where the node at each path of a YAML text starts. A path the text lacks, or a text that does not parse, has none. */
export function yamlPositions(text: string) {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter, stringKeys: true, schema: "core", resolveKnownTags: false });
  return (path: readonly (string | number)[]): { line?: number; column?: number } => {
    const node = document.errors.length ? undefined : document.getIn(path, true);
    if (!isNode(node) || !node.range) return {};
    const { line, col } = lineCounter.linePos(node.range[0]);
    return { line, column: col };
  };
}

// A catalog names a file by its label and then the problem. Every segment of a path a catalog loads fits its name rule.
const labelled = /^([\w.-]+(?:\/[\w.-]+)*): /;
const transpiled = /^task\.ts:(\d+):(\d+): /;
const parsed = / at line (\d+), column (\d+)/;

/**
 * A catalog's refusal as one diagnostic. The label of the file comes first, from the working tree at one of `roots` or
 * from a commit as its abbreviated name and a colon; what follows is the path from the workspace root. A position
 * comes from a transpiler's `task.ts:<line>:<column>` or a YAML parser's `at line <n>, column <n>`.
 */
export function loadDiagnostic(code: string, message: string, roots: readonly string[]): Diagnostic {
  const root = roots.find(prefix => message.startsWith(prefix));
  const relative = root === undefined ? message.replace(/^[0-9a-f]{12}:/, "") : message.slice(root.length);
  const named = labelled.exec(relative);
  const file = named?.[1] ?? "";
  const rest = named ? relative.slice(named[0].length) : relative;
  const ts = transpiled.exec(rest);
  if (ts) return { file, line: Number(ts[1]), column: Number(ts[2]), code, message: rest.slice(ts[0].length) };
  const yaml = parsed.exec(rest);
  return { file, ...(yaml && { line: Number(yaml[1]), column: Number(yaml[2]) }), code, message: rest };
}

/** By file, then position, a diagnostic without one first. */
export function byPosition(a: Diagnostic, b: Diagnostic) {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  return (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0);
}
