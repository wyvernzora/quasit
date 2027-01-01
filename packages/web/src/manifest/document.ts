import { isMap, parseDocument, type YAMLMap } from "yaml";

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
