import { Ajv2020 } from "ajv/dist/2020.js";

import { maxRunBytes } from "../../../durable/journal/ceilings.js";
import { list, object } from "../../check/answer.js";
import { limitNames } from "../../prepare/contract.js";

import type { OperationChange, OperationRequest, SetSecret } from "./request.js";

/** With the bounds of a body, it bounds how long the changes of one request take to apply. */
const maxChanges = 200;

/** The most tools of one connection that can be named one by one. */
const maxTools = 1000;

type Schema = Readonly<Record<string, unknown>>;

const nullable = (schema: Schema) => ({ anyOf: [schema, { type: "null" }] });

const text = { type: "string" };
/** Short enough for an index, and without the character that Postgres does not store. */
export const id = { type: "string", minLength: 1, maxLength: 200, pattern: "^[^\\u0000]+$" };
/** An account is shown to people, so it is no place for a control character. */
const account = { type: "string", maxLength: 200, pattern: "^(?=[^]*\\S)[^\\p{Cc}]+$" };
export const sequence = { type: "string", pattern: "^(0|[1-9][0-9]{0,18})$" };
const flag = { type: "boolean" };
const count = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const limits = {
  ...Object.fromEntries(limitNames.map(name => [name, count])),
  maxBytes: { ...count, maximum: maxRunBytes },
};

const producer = {
  oneOf: [
    object({ kind: { const: "schedule" }, cron: text, timezone: text }, "timezone"),
    object(
      {
        kind: { const: "poll" },
        taskId: id,
        // The longest interval in whole seconds that a timer of Node.js can wait.
        everyMs: { type: "integer", minimum: 1000, maximum: 2_147_483_000, multipleOf: 1000 },
        settings: { type: "object" },
      },
      "settings",
    ),
  ],
};

const change = (op: OperationChange["op"], properties: Record<string, Schema>, ...optional: string[]) =>
  object({ op: { type: "string", const: op }, ...properties }, ...optional);

const changes = [
  change(
    "setWorkflow",
    {
      ...{ workflowId: id, name: text, folder: text, enabled: flag, taskId: id, producer },
      ...{ input: { type: "object" }, overlap: flag },
    },
    ...["workflowId", "folder", "input", "overlap"],
  ),
  change("switchWorkflow", { workflowId: id, enabled: flag }),
  change("removeWorkflow", { workflowId: id }),
  change(
    "setConnection",
    {
      ...{ connectionId: id, name: text, driver: text, address: text },
      auth: nullable(object({ header: text, secret: text, account: nullable(account) })),
      tools: { anyOf: [{ const: "all" }, { ...list(id), maxItems: maxTools, uniqueItems: true }] },
    },
    "connectionId",
  ),
  change("removeConnection", { connectionId: id }),
  change("setSecret", { name: text, account: nullable(account), value: text }),
  change("deleteSecret", { name: text }),
  change("setServer", {
    limits: object(limits, ...limitNames),
    captureConversation: flag,
    maxSessions: nullable({ type: "integer", minimum: 1, maximum: 2_147_483_647 }),
    failureTaskId: nullable(id),
  }),
];

const request = object({
  ...{ installationId: id, restoreEpoch: sequence, ownerGeneration: sequence, requestId: text, liveId: id },
  intent: { enum: ["configure", "restrict"] },
  changes: {
    ...list({ type: "object", discriminator: { propertyName: "op" }, required: ["op"], oneOf: changes }),
    minItems: 1,
    maxItems: maxChanges,
  },
});

export interface SentRequest extends Omit<OperationRequest, "changes"> {
  readonly changes: readonly (Exclude<OperationChange, SetSecret> | (SetSecret & { readonly value: string }))[];
}

/** Whether a value has the form of a request. */
export const isOperationRequest = new Ajv2020({ discriminator: true }).compile<SentRequest>(request);
