import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";

import { codes, maxToolErrorText, type TaskLimits } from "@quasit/core";

import { maxRunBytes } from "../journal/ceilings.js";
import { pathPattern } from "../path.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";

import { type FrameKind, retryReasons } from "./kinds.js";
import { closed, distinct, flag, json, listOf, maxUnits, type Schema, sha256, tagged, text } from "./parts.js";
import { receipt } from "./receipt.js";
import { agreeing, heldInOrder } from "./saved-run/rules.js";
import { savedRun } from "./saved-run/schema.js";
import { rootFirst, selectors } from "./saved-run/selectors.js";
import { grantList, terms, toolList } from "./terms.js";
import { testRules } from "./test-rules.js";

/** A task can call a tool with any JSON value, which is recorded before the tool's contract refuses it. */
const anyJson = {};
const time = { type: "number" };
const count = { type: "integer", minimum: 0 };

const counts = { input: count, output: count, cacheRead: count, cacheWrite: count, totalTokens: count };
const breakdowns = { cacheWrite1h: count, reasoning: count, imageOutput: count };
const usage = {
  oneOf: [
    closed({ ...counts, complete: { const: true } }, breakdowns),
    closed({ complete: { const: false } }, { ...counts, ...breakdowns }),
  ],
};

const safeCount = { ...count, maximum: Number.MAX_SAFE_INTEGER };
const success = { at: time, status: { const: "succeeded" }, output: json };
const failure = {
  at: time,
  status: { enum: ["failed", "cancelled"] },
  error: { enum: Object.values(codes) },
  message: { type: "string", maxLength: 1024 },
};

const report = { type: "string", maxUnits: maxToolErrorText };
/** Only a tool that failed reports a text. */
const failedTool = { type: "object", properties: { status: { const: "failed" }, error: { const: codes.tool } } };
/** Only these leave it open what became of the request. */
const givenUp = { type: "object", properties: { error: { enum: [codes.timeout, codes.cancelled] } } };
const failedCall = {
  ...closed({ ...failure, chargedBytes: safeCount }, { errorText: report, operation: receipt, handedOff: flag }),
  dependentSchemas: { errorText: failedTool, handedOff: givenUp },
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

const limits = closed({
  timeoutMs: safeCount,
  maxDepth: safeCount,
  maxConcurrency: safeCount,
  maxToolCalls: safeCount,
  maxModelRequests: safeCount,
  maxTokens: safeCount,
  maxBytes: { ...count, maximum: maxRunBytes },
} satisfies Record<keyof TaskLimits, Schema>);
const taskPin = closed({ revision: sha256, digest: sha256 });
const snapshot = closed({ tasks: { type: "array", items: taskPin } }, { commit: text, overlayDigest: sha256 });
const withoutOverlay = { type: "object", properties: { overlayDigest: false } };
const envelope = {
  ...closed({ task: text, input: json, limits, snapshot, terms }, { test: testRules }),
  // Tasks read under an overlay are for a test run alone.
  anyOf: [{ required: ["test"], properties: { test: true } }, { properties: { snapshot: withoutOverlay } }],
};

const source = tagged("status", [
  closed({ name: text, status: { const: "listed" }, tools: toolList, grants: grantList }),
  closed({ name: text, status: { const: "unavailable" } }),
]);

const bodies: Readonly<Record<FrameKind, Schema>> = {
  envelope,
  run: savedRun(limits),
  discovery: closed({ at: time, listing: listOf(source, "name") }),
  open: closed({ at: safeCount, name: text, driver: text }, { ...callOptions, timeRefusal: flag }),
  enter: closed({ at: safeCount, deadlineAt: safeCount }),
  result: tagged("status", [closed({ ...success, chargedBytes: safeCount }, { operation: receipt }), failedCall]),
  close: tagged("status", [closed(success), closed(failure)]),
  message: closed({ at: time, message }),
  retry: closed({ at: time, reason: { enum: retryReasons } }),
};

const keywords = [distinct, maxUnits, rootFirst, heldInOrder, agreeing];
const ajv = new Ajv2020({ strict: true, discriminator: true, keywords });

/** Nothing refuses the root for time, so its open has no such mark. */
const markedBody = { type: "object", required: ["timeRefusal"], properties: { timeRefusal: true } };
const refusedRoot = {
  type: "object",
  required: ["path", "body"],
  properties: { path: { const: "0" }, body: markedBody },
};

const compile = (kind: FrameKind) =>
  ajv.compile({
    ...closed({
      kind: { const: kind },
      version: { type: "integer" },
      path: { type: "string", pattern: pathPattern },
      body: bodies[kind],
    }),
    not: refusedRoot,
  });

const compiled = new Map<FrameKind, ValidateFunction>();

/**
 * Refuse a frame that breaks a rule of its kind. The rule is given as its place in the schema, since where it was
 * broken in the frame can hold a key that the frame chose.
 */
export function checkRules(kind: FrameKind, frame: unknown) {
  const validate = compiled.get(kind) ?? compile(kind);
  compiled.set(kind, validate);
  refuseInvalid(validate, frame);
}

const isSelectors = ajv.compile(selectors);

/** Refuse selectors that are not in their one form, which are kept in the clear too. Gives the rule as above. */
export function checkSelectors(value: unknown) {
  refuseInvalid(isSelectors, value);
}

function refuseInvalid(validate: ValidateFunction, value: unknown) {
  if (!validate(value)) {
    throw new RecordRefusal(refusalCodes.invalid, validate.errors?.[0]?.schemaPath ?? "#");
  }
}
