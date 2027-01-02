import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vitest";

import { apiDocument } from "../src/index.js";

const operationsOf = ({ paths }: typeof apiDocument) =>
  Object.entries(paths).flatMap(([path, item]) =>
    Object.entries(item).map(([method, operation]) => ({
      name: `${method.toUpperCase()} ${path}`,
      operation: operation as unknown as Record<string, unknown> & { responses: Record<string, Answer> },
    })),
  );

const operations = operationsOf(apiDocument);

interface Answer {
  readonly $ref?: string;
  readonly content?: Record<string, { readonly schema?: Schema }>;
}

type Schema = Readonly<Record<string, unknown>> & { readonly $ref?: string };

/** What a local reference such as `#/components/schemas/SavedFailure` points at. */
function resolve<T extends { readonly $ref?: string }>(value: T): T {
  if (value.$ref === undefined) {
    return value;
  }
  const target = value.$ref
    .slice("#/".length)
    .split("/")
    .reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], apiDocument);
  return resolve(target as T);
}

const answers = operations.flatMap(({ name, operation }) =>
  Object.entries(operation.responses).map(([status, answer]) => ({ name, status, answer: resolve(answer) })),
);

test("every error is the shared failure", () => {
  const shared = (apiDocument.components?.schemas as Record<string, Schema>).SavedFailure;
  const errors = answers.filter(({ status }) => /^[45]/.test(status));
  expect(errors.length).toBeGreaterThan(0);
  for (const { name, status, answer } of errors) {
    const schema = answer.content?.["application/json"]?.schema;
    expect([name, status, schema && resolve(schema)]).toEqual([name, status, shared]);
  }
});

const isSchema = (value: unknown): value is Schema => typeof value === "object" && value !== null;

/** The object schemas that hold what the document does not describe, such as free input. */
const open = [
  // The requests that hold it add to it and close it.
  "/components/schemas/AskedTest",
  "/components/schemas/ConnectionTools/properties/tools/items/properties/input",
  "/components/schemas/ConnectionTools/properties/tools/items/properties/output",
  "/components/schemas/RunCall/properties/output",
  "/components/schemas/ToolList/properties/builtins/items/properties/input",
  "/components/schemas/ToolList/properties/builtins/items/properties/output",
];

/**
 * Where the document declares an object without saying what else it may hold, as JSON Pointers. One with a `oneOf` is
 * closed by the schemas that it names.
 */
function leftOpen(value: unknown, at: string): string[] {
  if (!isSchema(value)) {
    return [];
  }
  const closed = "additionalProperties" in value || "unevaluatedProperties" in value || "oneOf" in value;
  const here = value.type === "object" && !closed ? [at] : [];
  const inner = Object.entries(value).flatMap(([key, held]) =>
    leftOpen(held, `${at}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`),
  );
  return [...here, ...inner];
}

test("every object says what else it may hold, except the ones that hold what the document does not describe", () => {
  expect(leftOpen(apiDocument, "").sort()).toEqual(open);
});

const untyped = [
  // Any JSON value, since a task can call a tool with one that the tool refuses.
  "runCall.ts input?: unknown;",
];

/**
 * A line of code, not of a comment, that types something as `unknown`; a map of free values is one such line. A property
 * of that name is none, nor is the text `'unknown'` as a value.
 */
const untypedProperty = /^(?!\s*(\/?\*|\/\/)).*(?<!')\bunknown\b(?!\??:)/;

test("a generated type gives each property the type the document gives it", async () => {
  const types = join(import.meta.dirname, "..", "src", "generated", "types");
  const found: string[] = [];
  for (const file of await readdir(types)) {
    const lines = (await readFile(join(types, file), "utf8")).split("\n");
    const untypedLines = lines.filter(line => untypedProperty.test(line) && !line.includes("[key: string]: unknown"));
    found.push(...untypedLines.map(line => `${file} ${line.trim()}`));
  }
  expect(found).toEqual(untyped);
});
