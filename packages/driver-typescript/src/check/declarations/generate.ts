import { compile, type JSONSchema } from "json-schema-to-typescript";

import type { JsonObject } from "@quasit/core";

import { contextDeclaration, inputKey, outputKey } from "./context.js";
import { declarationParts } from "./parts.js";
import { schemaPart } from "./schema.js";

/** The first line of every generated file, so that a tool can tell a generated file from a handwritten one. */
export const declarationsMarker =
  "// Generated from the schemas of this task and of its tools. Do not edit: it is rewritten.";

/** One binding as its caller sees it. Without schemas, its input and output are unknown. */
export interface ToolTypes {
  readonly alias: string;
  readonly description: string;
  readonly input?: JsonObject;
  readonly output?: JsonObject;
  /** The properties the binding pins, which a call may not send again. */
  readonly pinned?: readonly string[];
}

export interface TaskTypes {
  readonly input: JsonObject;
  readonly output: JsonObject;
  readonly tools: readonly ToolTypes[];
}

const rootName = "QuasitDeclarationsRoot";

// Nothing is resolved outside the schema: no file, no URL. The engine accepts only references inside a schema anyway.
const converterOptions = {
  bannerComment: "",
  format: true,
  enableConstEnums: false,
  cwd: "/",
  $refOptions: { resolve: { external: false, file: false, http: false } },
} as const;

/** The most text one tool's types may take, and the task's own. A tool over it is typed as unknown. */
export const declarationsBudget = 256 * 1024;

type Part = readonly [key: string, schema: JsonObject, title: string];

/**
 * Convert the parts as one document, so that every type name is unique, and name the type of each part. It fails when
 * the text passes the budget of `count` tools.
 */
async function convert(parts: readonly Part[], count: number) {
  const properties = Object.fromEntries(parts.map(([key, schema, title]) => [key, schemaPart(schema, key, title)]));
  const document = { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
  const text = await compile(document as JSONSchema, rootName, converterOptions);
  if (text.length > declarationsBudget * count) {
    throw new Error("The types are over their budget");
  }
  return declarationParts(text, rootName);
}

/** The tools whose two schemas convert on their own. A tool whose schemas do not is typed as unknown. */
async function convertibleParts(tools: readonly (readonly Part[])[]) {
  const converted = await Promise.all(tools.map(parts => convert(parts, 1).catch(() => undefined)));
  return tools.filter((_, index) => converted[index]).flat();
}

// One document converts faster than each schema alone, which is needed only to find a schema that fails or is over
// its budget: the document is within one budget only if each of its tools is.
async function convertTask(own: readonly Part[], tools: readonly (readonly Part[])[]) {
  const whole = await convert([...own, ...tools.flat()], 1).catch(() => undefined);
  if (whole) {
    return whole;
  }
  const parts = await convertibleParts(tools);
  return convert([...own, ...parts], 1 + parts.length / 2);
}

function ownParts(input: JsonObject, output: JsonObject): Part[] {
  return [
    ["input", input, "Input"],
    ["output", output, "Output"],
    // Reserves the name, so that no definition of a tool's schema takes it.
    ["context", { type: "object", properties: {}, additionalProperties: false }, "Context"],
  ];
}

function toolParts(tools: readonly ToolTypes[]) {
  return tools.flatMap(({ alias, input, output }, index): Part[][] =>
    input && output
      ? [
          [
            [inputKey(index), input, alias + " input"],
            [outputKey(index), output, alias + " output"],
          ],
        ]
      : [],
  );
}

/**
 * The declarations of one TypeScript task: `Input` and `Output` from its manifest and `Context`, whose `tools` has one
 * function per binding taking the target's input as the caller sees it, which never holds a pinned property, and
 * returning a promise of its output. A tool whose schemas cannot be converted is typed as unknown and named in `untyped`.
 */
export async function declarations({ input, output, tools }: TaskTypes) {
  const { text, names } = await convertTask(ownParts(input, output), toolParts(tools));
  if (names.get("input") !== "Input" || names.get("output") !== "Output" || names.get("context") !== "Context") {
    throw new Error("The task's own types did not keep their names");
  }
  const untyped = tools
    .filter((tool, index) => tool.input && tool.output && !names.has(inputKey(index)))
    .map(tool => tool.alias);
  return { text: declarationsMarker + "\n" + text + contextDeclaration(tools, names), untyped };
}
