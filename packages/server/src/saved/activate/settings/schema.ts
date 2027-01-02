import { list, object } from "../../check/answer.js";
import { limitNames } from "../../prepare/contract.js";

const text = { type: "string" };
const textOrNull = { type: ["string", "null"] };
const flag = { type: "boolean" };
const count = { type: "integer", minimum: 0 };
const anyObject = { type: "object" };

const producer = {
  anyOf: [
    object({ kind: { const: "schedule" }, cron: text, timezone: text }),
    object({ kind: { const: "poll" }, taskId: text, everyMs: count, settings: anyObject }),
  ],
};
const automation = object({
  ...{ id: text, name: text, setId: textOrNull, enabled: flag, taskId: text, producer },
  ...{ input: anyObject, overlap: flag },
});
const connection = object({
  ...{ id: text, name: text, driver: text, address: text },
  auth: { anyOf: [{ type: "null" }, object({ header: text, secret: text, account: textOrNull })] },
  tools: { anyOf: [{ const: "all" }, list(text)] },
});
const provider = object({
  ...{ id: text, address: textOrNull },
  models: list(object({ id: text, contextTokens: count, outputTokens: count, reasoning: flag })),
  auth: object({ secret: text, account: textOrNull }),
});
const server = object({
  limits: object(Object.fromEntries(limitNames.map(name => [name, count])), ...limitNames),
  captureConversation: flag,
  maxSessions: { type: ["integer", "null"], minimum: 1 },
  failureTaskId: textOrNull,
});

/** What settings are stored as. It says what there is, and not what a request may ask for. */
export const settingsSchema = object(
  {
    form: { const: 2 },
    ...{ workflows: list(automation), connections: list(connection), providers: list(provider), server },
  },
  "providers",
);
