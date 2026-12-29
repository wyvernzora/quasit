import { isMap, isScalar, type ParsedNode, parseDocument, Scalar } from "yaml";

/** The text of a `task.yaml` with one part changed, or why that part cannot be changed but by editing the text. */
export type Edited = { readonly text: string } | { readonly refusal: string };

const refusals = {
  unread: "The server would not read this task.yaml. Edit it in the Code tab.",
  mapping: "This task.yaml is not a mapping. Edit it in the Code tab.",
  description: "This task.yaml has no description that can be changed here. Edit it in the Code tab.",
} as const;

interface Manifest {
  readonly value: Readonly<Record<string, unknown>>;
  readonly description: Scalar.Parsed;
}

/** A description of its own: text, under no anchor and not an alias. */
const isOwnText = (node: ParsedNode | undefined): node is Scalar.Parsed =>
  isScalar(node) && typeof node.value === "string" && node.anchor === undefined;

/** The manifest in `source`, read as the server reads one, or why it has no description to change. */
function readManifest(source: string): Manifest | keyof typeof refusals {
  const document = parseDocument(source, { stringKeys: true, schema: "core", resolveKnownTags: false });
  if (document.errors.length > 0 || document.warnings.length > 0) {
    return "unread";
  }
  if (!isMap(document.contents)) {
    return "mapping";
  }
  const description = document.contents.get("description", true) as ParsedNode | undefined;
  if (!isOwnText(description)) {
    return "description";
  }
  try {
    // It throws on any alias, which the server refuses too.
    return { value: document.toJS({ maxAliasCount: 0 }) as Manifest["value"], description };
  } catch {
    return "unread";
  }
}

/** Put `scalar` in the place of `node`. Of a block scalar, the comment on its first line and the blank lines after it stay. */
function splice(source: string, { type, range: [start, end] }: Scalar.Parsed, scalar: string) {
  const old = source.slice(start, end);
  const isBlock = type === Scalar.BLOCK_LITERAL || type === Scalar.BLOCK_FOLDED;
  const comment = isBlock ? (/^\S+([^\r\n]*)/.exec(old)?.[1] ?? "") : "";
  const blankLines = isBlock ? old.slice(old.trimEnd().length) : "";
  return source.slice(0, start) + scalar + comment + blankLines + source.slice(end);
}

/** The description in the text of a `task.yaml`, or none when it is one `setDescription` refuses to change. */
export function descriptionOf(source: string) {
  const manifest = readManifest(source);
  return typeof manifest === "string" ? undefined : String(manifest.description.value);
}

/**
 * Set the description in the text of a `task.yaml`, every other byte of which stays as it was. It is spelled in the
 * quotes the old one has, else plain, and in double quotes when that does not read back. Double quotes the old one could
 * not do without are not kept, so that undoing a change that needed them gives the text before it.
 */
export function setDescription(source: string, description: string): Edited {
  const manifest = readManifest(source);
  if (typeof manifest === "string") {
    return { refusal: refusals[manifest] };
  }
  const { type, value } = manifest.description;
  /** The text with `scalar` for its description, or none when that does not read back as `wanted` and all else as it was. */
  const checked = (scalar: string, wanted: string) => {
    const text = splice(source, manifest.description, scalar);
    const read = readManifest(text);
    const expected = JSON.stringify({ ...manifest.value, description: wanted });
    return typeof read === "object" && JSON.stringify(read.value) === expected ? text : undefined;
  };
  const quoted = JSON.stringify(description);
  let preferred = description;
  if (type === Scalar.QUOTE_SINGLE) {
    preferred = "'" + description.replaceAll("'", "''") + "'";
  } else if (type === Scalar.QUOTE_DOUBLE && checked(String(value), String(value)) !== undefined) {
    preferred = quoted;
  }
  const text = checked(preferred, description) ?? checked(quoted, description);
  return text === undefined ? { refusal: refusals.description } : { text };
}
