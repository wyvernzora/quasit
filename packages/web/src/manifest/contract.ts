import { isMap } from "yaml";

import { contentOf, type Edited, readManifest, valueOf } from "./document.js";
import { indentAt, lineBreakOf, withLine } from "./lines.js";
import { outdented, type Place, placesIn, type SchemaKey, schemaKeys } from "./places.js";

export { type SchemaKey, schemaKeys };

/** The YAML under each key as a text of its own, without the indentation it has in the file; empty for a key without any. */
export type Schemas = Readonly<Record<SchemaKey, string>>;

const refusals = {
  part: "This task.yaml has no input and output that can be changed here. Edit it in the Code tab.",
  text: "This cannot stand in task.yaml as it is written.",
} as const;

/** The manifest with its places, once each text alone reads as the value the file has there. */
function readContract(source: string) {
  const manifest = readManifest(source, placesIn(source));
  if (typeof manifest === "string") {
    return manifest;
  }
  const { value, part } = manifest;
  const reads = schemaKeys.every(
    key => part[key] === undefined || JSON.stringify(valueOf(part[key].text)) === JSON.stringify(value[key]),
  );
  return reads ? manifest : "part";
}

/** The schemas in the text of a `task.yaml`, why `setSchema` would not change them, or that the text is no manifest. */
export function contractOf(source: string): { readonly schemas: Schemas } | { readonly refusal: string } | "unread" {
  const manifest = readContract(source);
  if (typeof manifest === "string") {
    return manifest === "part" ? { refusal: refusals.part } : "unread";
  }
  const { input, output } = manifest.part;
  return { schemas: { input: input?.text ?? "", output: output?.text ?? "" } };
}

/** What keeps a text from being a schema: the line that is not valid YAML, or that it holds nothing, or no mapping. */
export function schemaProblem(text: string): number | "empty" | "mapping" | undefined {
  const { line, contents } = contentOf(text);
  if (line !== undefined) {
    return line;
  }
  return contents === null ? "empty" : isMap(contents) ? undefined : "mapping";
}

/** `text` as the file is to have it: without blank lines at its end or an indentation of its own. */
function trimmed(text: string) {
  const { contents } = contentOf(text);
  return outdented(text.replace(/(?:\n[ \t]*)+$/, ""), contents ? indentAt(text, contents.range[0]) : 0);
}

/** Whether `text` is a flow mapping and nothing else, which can stand beside its key. */
function isFlow(text: string) {
  const { contents } = contentOf(text);
  return isMap(contents) && contents.flow === true && contents.range[0] === 0 && contents.range[1] === text.length;
}

/** A text to put under a key, and the place the key has in `source`, if any. */
interface Edit {
  readonly source: string;
  readonly key: SchemaKey;
  readonly place: Place | undefined;
  readonly text: string;
}

function put({ source, key, place, text }: Edit) {
  const lineBreak = lineBreakOf(source);
  const indentation = " ".repeat(place?.indent ?? 2);
  const lines = text
    .split("\n")
    .map(line => (line === "" ? "" : indentation + line))
    .join(lineBreak);
  if (place === undefined) {
    return withLine(source, source.length, key + ":" + lineBreak + lines);
  }
  const { beside, from, head, start, end, until } = place;
  if (beside && isFlow(text)) {
    return source.slice(0, start) + lines.slice(indentation.length) + source.slice(end);
  }
  if (start === until) {
    return withLine(source, start, lines);
  }
  const lastBreak = /\r?\n$/.exec(source.slice(start, until))?.[0] ?? "";
  const before = beside ? source.slice(0, from) + head + lineBreak : source.slice(0, start);
  return before + lines + lastBreak + source.slice(until);
}

/**
 * The file with the key's bytes as `published` has them, when they show as `text` beside the same anchor and comment, and
 * with a line break before what follows them.
 */
function putPublished({ source, key, place, text }: Edit, published: string) {
  const manifest = readContract(published);
  const own = typeof manifest === "string" ? undefined : manifest.part[key];
  if (place === undefined || own?.text !== text || own.head !== place.head) {
    return undefined;
  }
  const bytes = published.slice(own.from, own.until);
  const rest = source.slice(place.until);
  return source.slice(0, place.from) + bytes + (rest === "" || bytes.endsWith("\n") ? "" : lineBreakOf(source)) + rest;
}

/** What the file may become, the best first: as `published` has it, as it is when it shows as the text, or edited. */
const candidates = (edit: Edit, published: string | undefined) => [
  published === undefined ? undefined : putPublished(edit, published),
  edit.place?.text === edit.text ? edit.source : undefined,
  put(edit),
];

/**
 * Set one schema in the text of a `task.yaml` to `text`, YAML of its own that `schemaProblem` finds nothing in. The
 * lines of every other key stay as they were, and a schema that is again as `published` has it gets Published's bytes. One
 * that was beside its key stays there while it is a flow mapping and else goes on the lines below; a key the file does
 * not have goes at its end.
 */
export function setSchema(source: string, published: string | undefined, key: SchemaKey, text: string): Edited {
  const manifest = readContract(source);
  if (typeof manifest === "string") {
    return { refusal: refusals.part };
  }
  const wanted = JSON.stringify({ ...manifest.value, [key]: valueOf(text) });
  const edit = { source, key, place: manifest.part[key], text: trimmed(text) };
  const edited = candidates(edit, published).find(candidate => {
    const read = candidate === undefined ? undefined : readContract(candidate);
    return typeof read === "object" && JSON.stringify(read.value) === wanted;
  });
  return edited === undefined ? { refusal: refusals.text } : { text: edited };
}
