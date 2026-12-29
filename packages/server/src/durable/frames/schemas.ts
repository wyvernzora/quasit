import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";

import { codes, type TaskLimits } from "@quasit/core";

import { maxRunBytes } from "../journal/ceilings.js";
import { pathPattern } from "../path.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";

import { type FrameKind, retryReasons } from "./kinds.js";

type Schema = Readonly<Record<string, unknown>>;

const text = { type: "string" };
const json = { type: "object" };
/** A task can call a tool with any JSON value, which is recorded before the tool's contract refuses it. */
const anyJson = {};
const time = { type: "number" };
const flag = { const: true };
const count = { type: "integer", minimum: 0 };
const sha256 = { type: "string", pattern: "^[0-9a-f]{64}$" };

/** An object of these members and no other, each required unless `optional` holds it. */
const closed = (required: Schema, optional: Schema = {}) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(required),
  properties: { ...required, ...optional },
});

/** The one schema whose `tag` the value has, so that a refusal names that schema's rule. */
const tagged = (tag: string, oneOf: readonly Schema[]) => ({
  type: "object",
  discriminator: { propertyName: tag },
  oneOf,
});

const counts = { input: count, output: count, cacheRead: count, cacheWrite: count, totalTokens: count };
const breakdowns = { cacheWrite1h: count, reasoning: count, imageOutput: count };
const usage = {
  oneOf: [
    closed({ ...counts, complete: { const: true } }, breakdowns),
    closed({ complete: { const: false } }, { ...counts, ...breakdowns }),
  ],
};

const success = { at: time, status: { const: "succeeded" }, output: json };
const failure = {
  at: time,
  status: { enum: ["failed", "cancelled"] },
  error: { enum: Object.values(codes) },
  message: { type: "string", maxLength: 1024 },
};

const part = tagged("type", [
  closed({ type: { const: "text" }, text }),
  closed({ type: { const: "toolCall" }, id: text, name: text, arguments: json }, { malformed: flag }),
]);
const message = tagged("role", [
  closed({ role: { enum: ["system", "user"] }, text }),
  closed({ role: { const: "assistant" }, content: { type: "array", items: part }, stopReason: text }, { usage }),
  closed({ role: { const: "tool" }, callId: text, name: text, text, isError: { type: "boolean" } }),
]);

const callOptions = {
  revision: text,
  readOnly: flag,
  mode: { enum: ["pinned", "mocked", "live", "refused"] },
  unlisted: flag,
  input: anyJson,
};

const limit = { ...count, maximum: Number.MAX_SAFE_INTEGER };
const limits = closed({
  timeoutMs: limit,
  maxDepth: limit,
  maxConcurrency: limit,
  maxToolCalls: limit,
  maxModelRequests: limit,
  maxTokens: limit,
  maxBytes: { ...count, maximum: maxRunBytes },
} satisfies Record<keyof TaskLimits, Schema>);
const snapshot = closed({ tasks: { type: "array", items: sha256 } }, { commit: text, overlayDigest: sha256 });
const withoutOverlay = { type: "object", properties: { overlayDigest: false } };
const envelope = {
  ...closed({ task: text, input: json, limits, snapshot }, { test: json }),
  // Tasks read under an overlay are for a test run alone.
  anyOf: [{ required: ["test"], properties: { test: true } }, { properties: { snapshot: withoutOverlay } }],
};

const bodies: Readonly<Record<FrameKind, Schema>> = {
  envelope,
  discovery: closed({ at: time, listing: { type: "array", maxItems: 0 } }),
  open: closed({ at: time, name: text, driver: text }, callOptions),
  result: tagged("status", [closed(success), closed(failure, { errorText: text })]),
  close: tagged("status", [closed(success), closed(failure)]),
  message: closed({ at: time, message }),
  retry: closed({ at: time, reason: { enum: retryReasons } }),
};

export const isFrameKind = (kind: string) => Object.hasOwn(bodies, kind);

const ajv = new Ajv2020({ strict: true, discriminator: true });

const compile = (kind: FrameKind) =>
  ajv.compile(
    closed({
      kind: { const: kind },
      version: { type: "integer" },
      path: { type: "string", pattern: pathPattern },
      body: bodies[kind],
    }),
  );

const compiled = new Map<FrameKind, ValidateFunction>();

/**
 * Refuse a frame that breaks a rule of its kind. The rule is given as its place in the schema, since where it was
 * broken in the frame can hold a key that the frame chose.
 */
export function checkRules(kind: FrameKind, frame: unknown) {
  const validate = compiled.get(kind) ?? compile(kind);
  compiled.set(kind, validate);
  if (!validate(frame)) {
    throw new RecordRefusal(refusalCodes.invalid, validate.errors?.[0]?.schemaPath ?? "#");
  }
}
