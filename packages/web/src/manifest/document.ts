import { isMap, parseDocument, type ParsedNode, type YAMLError, type YAMLMap } from "yaml";

/** The text of a `task.yaml` with one part changed, or why that part cannot be changed but by editing the text. */
export type Edited = { readonly text: string } | { readonly refusal: string };

/** Why no part of a `task.yaml` can be changed here. */
export const unreadable = {
  unread: "The server would not read this task.yaml. Edit it in the Code tab.",
  mapping: "This task.yaml is not a mapping. Edit it in the Code tab.",
} as const;

/** What a manifest holds, and where in its text one part of it is. */
export interface Manifest<Part> {
  readonly value: Readonly<Record<string, unknown>>;
  readonly part: Part;
}

const parse = (source: string) => parseDocument(source, { stringKeys: true, schema: "core", resolveKnownTags: false });

/**
 * The line of the first problem. One indented too far is reported from the value before it on, whose key it seems a part
 * of, and one of a text that ends too early at its end, past any blank lines.
 */
function lineOf(source: string, [first, ...others]: readonly YAMLError[]) {
  const joined = others.find(({ code, pos }) => code === "MULTILINE_IMPLICIT_KEY" && pos[0] === first?.pos[0]);
  const line = (joined?.linePos?.[1] ?? first?.linePos?.[0])?.line ?? 1;
  return source
    .split("\n")
    .slice(0, line)
    .join("\n")
    .replace(/[ \t\r\n]+$/, "")
    .split("\n").length;
}

/** The mapping, list or scalar `source` holds, if any, or the `line` that keeps the server from reading it. */
export function contentOf(source: string): { readonly line?: number; readonly contents: ParsedNode | null } {
  const { errors, warnings, contents } = parse(source);
  const problems = [...errors, ...warnings];
  return problems.length > 0 ? { line: lineOf(source, problems), contents: null } : { contents };
}

/** What a text that can be read holds, or nothing when it has an alias, which the server refuses. */
export function valueOf(source: string): unknown {
  try {
    return parse(source).toJS({ maxAliasCount: 0 });
  } catch {
    return undefined;
  }
}

/**
 * The manifest in `source`, read as the server reads one, with the part `partOf` finds in it, or why it has none to
 * change: `part` when `partOf` finds none.
 */
export function readManifest<Part extends object>(
  source: string,
  partOf: (mapping: YAMLMap.Parsed) => Part | undefined,
): Manifest<Part> | keyof typeof unreadable | "part" {
  const document = parse(source);
  if (document.errors.length > 0 || document.warnings.length > 0) {
    return "unread";
  }
  if (!isMap(document.contents)) {
    return "mapping";
  }
  const part = partOf(document.contents);
  if (part === undefined) {
    return "part";
  }
  try {
    // It throws on any alias, which the server refuses too.
    return { value: document.toJS({ maxAliasCount: 0 }) as Manifest<Part>["value"], part };
  } catch {
    return "unread";
  }
}
