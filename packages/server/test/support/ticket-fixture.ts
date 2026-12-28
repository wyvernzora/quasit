import type { HostTool, JsonObject } from "@quasit/core";

export const scenarios = ["open", "closed", "stale", "missing-reference"] as const;
export type Scenario = (typeof scenarios)[number];

function object(properties: JsonObject) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

/**
 * One in-memory ticket per demo. Both host operations take any ID, as a ticket system's do, so the example's tasks are
 * written against that contract, and answer only for the selected one.
 */
export function ticketFixture(id: Scenario) {
  const ticket = {
    id,
    version: 1,
    open: id !== "closed",
    message: "Where is my parcel?",
    orderRef: id === "missing-reference" ? "" : "ORD-123",
  };
  const key = { id: { type: "string" } };
  const version = { type: "integer" };
  let queue: string | undefined;
  const tools: HostTool[] = [
    {
      contract: {
        name: "fixture/get-ticket",
        description: "Read the selected ticket.",
        input: object(key),
        output: object({
          ...key,
          version,
          open: { type: "boolean" },
          message: { type: "string" },
          orderRef: { type: "string" },
        }),
      },
      execute(input) {
        if (input.id !== id) {
          return Promise.reject(new Error("No such ticket"));
        }
        const snapshot = { ...ticket };
        // Simulate an edit by another operator immediately after the read.
        if (id === "stale") {
          ticket.version++;
        }
        return Promise.resolve(snapshot);
      },
    },
    {
      contract: {
        name: "fixture/read-policy",
        description: "Read the support policy.",
        input: object({}),
        output: object({ policy: { type: "string" } }),
      },
      execute() {
        return Promise.resolve({ policy: "Classify parcel tracking requests as order." });
      },
    },
    {
      contract: {
        name: "fixture/conditional-route",
        description: "Route the selected ticket if it remains open at the supplied version.",
        input: object({ ...key, version, queue: { type: "string", enum: ["orders", "general", "review"] } }),
        output: object({ applied: { type: "boolean" } }),
      },
      execute(input, signal) {
        signal.throwIfAborted();
        // Check and commit without yielding. A second write at this version must fail.
        if (input.id !== id || !ticket.open || ticket.version !== input.version || typeof input.queue !== "string") {
          return Promise.resolve({ applied: false });
        }
        queue = input.queue;
        ticket.version++;
        return Promise.resolve({ applied: true });
      },
    },
  ];
  return { tools, current: () => ({ ...ticket, queue }) };
}
