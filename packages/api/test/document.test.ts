import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vitest";

import { apiDocument } from "../src/index.js";
import * as internal from "../src/internal.js";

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

test("the served document leaves out what is marked as internal, and nothing else", () => {
  const all = operationsOf(internal.wholeDocument);
  const marked = all.filter(({ operation }) => operation["x-internal"] === true);
  expect(marked.length).toBeGreaterThan(0);
  expect(operations).toEqual(all.filter(one => !marked.includes(one)));
  expect(Object.values(apiDocument.paths).filter(item => Object.keys(item).length === 0)).toEqual([]);
  const served = JSON.stringify(apiDocument);
  for (const [kind, components] of Object.entries(apiDocument.components ?? {})) {
    const unused = Object.keys(components as object).filter(name => !served.includes(`"#/components/${kind}/${name}"`));
    expect([kind, unused]).toEqual([kind, []]);
  }
  const functions = Object.entries(internal).filter(([, value]) => typeof value === "function");
  expect(functions.map(([name]) => name).sort()).toEqual(marked.map(({ operation }) => operation.operationId).sort());
});

/** What a local reference such as `#/components/schemas/Failure` points at. */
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

test("a 200 or 201 JSON body is an object schema at the top, and every error is the shared failure", () => {
  const failure = apiDocument.components?.schemas as Record<string, Schema>;
  for (const { name, status, answer } of answers) {
    const schema = answer.content?.["application/json"]?.schema;
    if (status === "200" || status === "201") {
      const top = resolve(schema ?? {});
      expect([name, status, top.type, top.oneOf, top.allOf, top.anyOf]).toEqual([
        name,
        status,
        "object",
        undefined,
        undefined,
        undefined,
      ]);
    }
    if (/^[45]/.test(status)) {
      expect([name, status, schema && resolve(schema)]).toEqual([name, status, failure.Failure]);
    }
  }
});

/** The properties of answers that a server may leave out, each where it sits; every other property is required. */
const optional = [
  "Failure.message",
  "Failure.runId",
  "Failure.member",
  "Failure.error",
  "Failure.paths",
  "Failure.check",
  "CheckAnswer.commit",
  "Diagnostic.line",
  "Diagnostic.column",
  "Draft.published",
  "readCommit.200.commit",
  "readCommit.200.message",
  "readCommit.200.committedAt",
  "listContracts.200.commit",
  "Tool.schemaTier",
  "Tool.readOnly",
  "WorkflowState.polledAt",
  "WorkflowState.error",
  "WorkflowState.nextAt",
  "RunStats.durationMs",
  "RunStats.running.oldestStartedAt",
  "RunSummary.endedAt",
  "RunSummary.commit",
  "RunSummary.test",
  "RunSummary.overlayDigest",
  "RunSummary.workflow",
  "RunSummary.origin",
  "RunSummary.failedRun",
  "readRun.200.incompleteTail",
  "CallStarted.queuedAt",
  "CallStarted.parentId",
  "CallStarted.revision",
  "CallStarted.readOnly",
  "CallStarted.mode",
  "CallStarted.unlisted",
  "CallStarted.input",
  "CallFinished.output",
  "CallFinished.error",
  "CallFinished.errorText",
  "CallFinished.usage",
  "RunEnded.error",
  "Payload.value",
  "Payload.redacted",
  "Payload.redactedPaths",
  "TokenUsage.input",
  "TokenUsage.output",
  "TokenUsage.cacheRead",
  "TokenUsage.cacheWrite",
  "TokenUsage.totalTokens",
  "TokenUsage.cacheWrite1h",
  "TokenUsage.reasoning",
  "TokenUsage.imageOutput",
  "AssistantMessage.usage",
  "ToolCallPart.malformed",
  "readTaskHistory.200.cursor",
  "listRuns.200.next",
  "readWorkspaceFiles.200.commit",
  "readWorkspaceFiles.200.overlays",
  "WorkspaceTasks.commit",
  "ListedTask.path",
  "ListedTask.unlisted",
  "ListedTask.tools[].pinned",
  "WrittenWorkflow.folder",
  "WrittenWorkflow.input",
  "Trigger.every",
  "Trigger.with",
  "Trigger.overlap",
  "HttpConnection.auth",
  "McpConnection.auth",
  "ServerSettings.limits",
  "ServerSettings.limits.timeoutMs",
  "ServerSettings.limits.maxDepth",
  "ServerSettings.limits.maxConcurrency",
  "ServerSettings.limits.maxToolCalls",
  "ServerSettings.limits.maxModelRequests",
  "ServerSettings.limits.maxTokens",
  "ServerSettings.limits.maxBytes",
  "ServerSettings.captureConversation",
  "ServerSettings.maxSessions",
  "ServerSettings.onFailure",
  "ServerSettings.publisher",
  "listSecrets.200.secrets[].unreadable",
];

/**
 * Where each schema an answer uses leaves a property out of `required`, following a reference once for each set of
 * `also`, the properties that a schema composing this one with `allOf` requires.
 */
function leftOut(schema: Schema | undefined, name: string, seen: Set<string>, also: readonly string[] = []): string[] {
  if (schema === undefined) {
    return [];
  }
  if (schema.$ref === undefined) {
    return leftOutHere(schema, name, seen, also);
  }
  const named = schema.$ref.split("/").at(-1) ?? name;
  const beside = leftOutHere(schema, named, seen, also);
  const visit = JSON.stringify([named, ...also]);
  if (seen.has(visit)) {
    return beside;
  }
  seen.add(visit);
  return [...leftOut(resolve(schema), named, seen, also), ...beside];
}

/** The same for what a schema says itself, which is also what it says beside a reference. */
function leftOutHere(schema: Schema, name: string, seen: Set<string>, also: readonly string[]): string[] {
  const required = [...((schema.required ?? []) as string[]), ...also];
  const properties = Object.entries((schema.properties ?? {}) as Record<string, Schema>);
  const held = [schema.items, schema.additionalProperties].filter(isSchema);
  const parts = (key: "allOf" | "anyOf" | "oneOf") => (Array.isArray(schema[key]) ? schema[key] : []).filter(isSchema);
  return [
    ...properties.flatMap(([key, property]) => [
      ...(required.includes(key) ? [] : [`${name}.${key}`]),
      ...leftOut(property, `${name}.${key}`, seen),
    ]),
    ...held.flatMap(inner => leftOut(inner, `${name}[]`, seen)),
    ...parts("allOf").flatMap(part => leftOut(part, name, seen, required)),
    ...[...parts("anyOf"), ...parts("oneOf")].flatMap(part => leftOut(part, name, seen)),
  ];
}

const isSchema = (value: unknown): value is Schema => typeof value === "object" && value !== null;

test("every property of an answer is required, except the ones a server may leave out", () => {
  const seen = new Set<string>();
  const found = operations.flatMap(({ operation }) =>
    Object.entries(operation.responses).flatMap(([status, answer]) =>
      leftOut(
        resolve(answer).content?.["application/json"]?.schema,
        `${String(operation.operationId)}.${status}`,
        seen,
      ),
    ),
  );
  expect([...new Set(found)].sort()).toEqual([...optional].sort());
});

/** The object schemas that hold what the document does not describe: the document itself and free input. */
const open = [
  "/components/schemas/TestAnswer/properties/input",
  "/components/schemas/TestAnswer/properties/output",
  "/components/schemas/Tool/properties/input",
  "/components/schemas/Tool/properties/output",
  "/components/schemas/Trigger/properties/with",
  "/components/schemas/WrittenWorkflow/properties/input",
  "/paths/~1openapi.json/get/responses/200/content/application~1json/schema",
  "/paths/~1openapi.json/get/responses/200/content/application~1json/schema/properties/info",
  "/paths/~1openapi.json/get/responses/200/content/application~1json/schema/properties/paths",
  "/paths/~1runs/post/requestBody/content/application~1json/schema/properties/input",
];

/** Closed by each schema its tag picks: the validator does not count those as evaluated, so it cannot say so. */
const closedByItsParts = [
  "/components/schemas/AssistantPart",
  "/components/schemas/Connection",
  "/components/schemas/ConversationMessage",
  "/components/schemas/RunEvent",
];

/** Closed by the schema that holds them, which says what else the object may hold beside its `oneOf`. */
const closedAround = [
  "/components/schemas/Payload/oneOf/0/properties/value",
  "/paths/~1draft~1publish/post/requestBody/content/application~1json/schema/oneOf/0",
  "/paths/~1draft~1publish/post/requestBody/content/application~1json/schema/oneOf/1",
];

/** Where the document declares an object without saying what else it may hold, as JSON Pointers. */
function leftOpen(value: unknown, at: string): string[] {
  if (!isSchema(value)) {
    return [];
  }
  const closed = "additionalProperties" in value || "unevaluatedProperties" in value;
  const here = value.type === "object" && !closed ? [at] : [];
  const inner = Object.entries(value).flatMap(([key, held]) =>
    leftOpen(held, `${at}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`),
  );
  return [...here, ...inner];
}

test("every object says what else it may hold, except the ones that hold what the document does not describe", () => {
  expect(leftOpen(apiDocument, "").sort()).toEqual([...closedByItsParts, ...open, ...closedAround].sort());
});

const untyped = [
  // A schema names these again beside a `oneOf` that requires one of them, without a type.
  ...["publishDraftBody.ts version: unknown;", "publishDraftBody.ts overlay: unknown;"],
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
