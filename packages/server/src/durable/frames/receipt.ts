import { codes } from "@quasit/core";

import type { LeaseRecord } from "../../engine/tools/private/leases.js";

import type { OperationReceipt } from "./kinds.js";
import { closed, listOf, sha256, text } from "./parts.js";

const count = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
/** One claim or release names at most this many keys. */
const maxKeys = 1000;
const id = { type: "string", pattern: "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$" };
const win = { key: text, id };
const position = { ...count, maximum: maxKeys - 1 };

const leases = {
  acquired: { ...listOf(closed({ ...win, expiresAt: count, position }), "key"), maxItems: maxKeys },
  released: { ...listOf(closed(win), "key"), maxItems: maxKeys },
} satisfies Record<keyof LeaseRecord, unknown>;

const outcome = {
  type: "object",
  discriminator: { propertyName: "status" },
  oneOf: [
    closed({ status: { const: "succeeded" }, digest: sha256 }),
    closed({ status: { const: "failed" }, error: { enum: Object.values(codes) } }),
  ],
};

/** What a call did to the private state of its run. */
export const receipt = closed(
  { at: count, order: count, input: sha256, outcome } satisfies Record<
    keyof Omit<OperationReceipt, keyof LeaseRecord>,
    unknown
  >,
  leases,
);
