import {
  type ASTNode,
  type CompletionItem,
  CompletionItemKind,
  ErrorCode,
  getLanguageService,
  type JSONSchema,
  TextDocument,
  type TextEdit,
} from "vscode-json-languageservice";

import type { Schema } from "./served-schema.js";

const schemaUri = "quasit:schema";

/** A completion: what it puts in the place of `from` to `to`, and where the selection is in that. */
export interface Proposal {
  readonly label: string;
  readonly info: string;
  readonly isName: boolean;
  readonly from: number;
  readonly to: number;
  readonly insert: string;
  readonly selected: { readonly anchor: number; readonly head: number };
}

/** The library takes `1.0` for no integer, and the server takes it for one. */
function readIntegers(node: ASTNode) {
  if (node.type === "number") {
    Object.assign(node, { isInteger: Number.isInteger(node.value) });
  }
  node.children?.forEach(readIntegers);
}

const plain = (text: string) => text.replaceAll(/\\([^])/g, "$1");

/** What a snippet of the library inserts. Its first place to fill in, `$1` or `${1:…}`, is selected. */
function filled(snippet: string) {
  let insert = "";
  let selected: Proposal["selected"] | undefined;
  for (const [part, given] of snippet.matchAll(/\$\d+|\$\{\d+:((?:\\[^]|[^\\}])*)\}|\\[^]|[^\\$]+|\$/g)) {
    const isPlace = part.length > 1 && part.startsWith("$");
    const text = plain(isPlace ? (given ?? "") : part);
    if (isPlace) {
      selected ??= { anchor: insert.length, head: insert.length + text.length };
    }
    insert += text;
  }
  return { insert, selected: selected ?? { anchor: insert.length, head: insert.length } };
}

function proposal({ label, documentation = "", kind, textEdit }: CompletionItem, doc: TextDocument): Proposal {
  const { newText, range } = textEdit as TextEdit;
  const indent = /^ */.exec(doc.getText({ start: { ...range.start, character: 0 }, end: range.start }))?.[0] ?? "";
  return {
    label,
    info: typeof documentation === "string" ? documentation : documentation.value,
    isName: kind === CompletionItemKind.Property,
    from: doc.offsetAt(range.start),
    to: doc.offsetAt(range.end),
    ...filled(newText.replaceAll("\t", "  ").replaceAll("\n", "\n" + indent)),
  };
}

/** What a schema tells of a JSON text. The library is given no way to fetch one, and so follows no address. */
export function jsonService(schema: Schema) {
  const service = getLanguageService({});
  const served = { ...schema, id: schemaUri } as JSONSchema;
  service.configure({ schemas: [{ uri: schemaUri, fileMatch: ["*"], schema: served }] });
  const read = (text: string) => {
    const doc = TextDocument.create("quasit:value.json", "json", 0, text);
    const json = service.parseJSONDocument(doc);
    if (json.root) {
      readIntegers(json.root);
    }
    return { doc, json };
  };
  return {
    /** An error where the text is no JSON, and a warning where it breaks the schema, which the server decides. */
    async problems(text: string) {
      const { doc, json } = read(text);
      // Given with each text, since one that names a `$schema` of its own would not be checked by this one.
      const found = text.trim() === "" ? [] : await service.doValidation(doc, json, undefined, served);
      return found
        .filter(({ code }) => code !== ErrorCode.DuplicateKey)
        .map(({ range, message, severity }) => ({
          from: doc.offsetAt(range.start),
          to: doc.offsetAt(range.end),
          severity: severity === 1 ? ("error" as const) : ("warning" as const),
          message: typeof message === "string" ? message : message.value,
        }));
    },
    async proposals(text: string, at: number) {
      const { doc, json } = read(text);
      const list = await service.doComplete(doc, doc.positionAt(at), json);
      return list?.items.map(item => proposal(item, doc)) ?? [];
    },
    /** What the schema says of the name or value there, or an empty text. */
    async description(text: string, at: number) {
      const { doc, json } = read(text);
      const hover = await service.doHover(doc, doc.positionAt(at), json);
      // The library gives Markdown, in which it escaped the plain words of the schema.
      return plain([hover?.contents ?? []].flat().map(String).join("").replaceAll("&nbsp;", " "));
    },
  };
}
