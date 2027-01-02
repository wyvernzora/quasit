import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, QuasitError } from "@quasit/core";

import { list, object } from "../../check/answer.js";
import { type CheckContext, checkersVersion } from "../../check/context.js";
import type { OutstandingEdge } from "../../check/run/evidence.js";

import type { Expansion, Reduction } from "./restriction.js";
import type { Verification } from "./verify.js";

/** Change it whenever the form of what is written changes, and go on to read the forms before it. */
const formVersion = 2;

/**
 * By which rule a change was allowed. Change its version whenever it would allow something else for the same change.
 *
 * - `restriction`: every difference takes something away or renews a secret of the same known account, by a comparison
 *   of the two settings alone. No server was asked and no task was checked, and automations may be left blocked.
 * - `configuration`: nothing that an enabled automation or the failure task names anew has anything against it, what it
 *   keeps has nothing against it that it did not have before, and whatever one of them reaches anew was checked.
 */
export const ruleVersions = { restriction: 1, configuration: 2 } as const;

export type OperationRule = keyof typeof ruleVersions;

/** What the checker found valid, for what was reached anew. It says nothing of any other task. */
export interface ScopedCheck extends Verification {
  readonly checkersVersion: number;
  /** The one of the proposed settings. */
  readonly context: CheckContext;
}

/**
 * Why one change of the settings beside one live snapshot was allowed. It is of that pair and of that change, never of
 * the snapshot as a whole, and has no secret and no name of an account.
 */
export interface ChangeEvidence {
  readonly rule: OperationRule;
  readonly ruleVersion: number;
  readonly validationId: string;
  /** What was live. */
  readonly predecessorId: string;
  readonly snapshotId: string;
  readonly settings: { readonly id: string; readonly digest: string };
  readonly reductions: readonly Reduction[];
  readonly expansions: readonly Expansion[];
  /**
   * The enabled automations, and null for the failure task, that were left unable to start anything. The reasons are
   * not kept: there can be many, and what is live tells them.
   */
  readonly blocked: readonly (string | null)[];
  /** Null where nothing was reached anew. */
  readonly check: ScopedCheck | null;
  /** In epoch milliseconds of the database's clock. Nothing more can be decided by it at `expiresAt`. */
  readonly decidedAt: number;
  readonly expiresAt: number;
}

const text = { type: "string" };
const time = { type: "integer", minimum: 0 };

const reduction = object(
  {
    kind: {
      enum: [
        ...["workflow_removed", "workflow_disabled", "connection_removed", "connection_narrowed"],
        ...["provider_removed", "secret_deleted", "secret_renewed", "server_narrowed"],
      ],
    },
    id: text,
  },
  "id",
);
const expansion = object(
  { kind: { enum: ["workflow", "connection", "provider", "secret", "server"] }, id: text },
  "id",
);
const context = object({
  settings: object({ id: text, digest: text }),
  generations: object({ policy: text, permissions: text, credentials: text, builtins: text }),
  builtins: list(object({ id: text, name: text })),
  connections: list(object({ id: text, destination: text, contracts: text })),
});
const assumed = object({
  ...{ taskId: text, alias: text, connection: text, tool: text, contract: text },
  // An interface that an author only expects allows nothing here.
  basis: { const: "same destination" satisfies OutstandingEdge["basis"] },
});

const evidence = object({
  ...{ rule: { enum: Object.keys(ruleVersions) }, ruleVersion: time },
  ...{ validationId: text, predecessorId: text, snapshotId: text, settings: object({ id: text, digest: text }) },
  ...{ reductions: list(reduction), expansions: list(expansion) },
  blocked: list({ type: ["string", "null"] }),
  check: {
    anyOf: [{ type: "null" }, object({ taskIds: list(text), assumed: list(assumed), checkersVersion: time, context })],
  },
  ...{ decidedAt: time, expiresAt: time },
});

interface StoredEvidence {
  /** No other evidence has a field of this name, so none can be read as this nor this as any other. */
  readonly operation: typeof formVersion;
  readonly evidence: ChangeEvidence;
}

const hasForm = new Ajv2020().compile<StoredEvidence>(object({ operation: { const: formVersion }, evidence }));

function requireForm(stored: unknown): StoredEvidence {
  if (!hasForm(stored)) {
    throw new QuasitError(codes.internal, "The evidence of a change of the settings has another form");
  }
  return stored;
}

/** Evidence as the UTF-8 of its JSON text. */
export const encodeChangeEvidence = (given: ChangeEvidence): Uint8Array =>
  Buffer.from(JSON.stringify(requireForm({ operation: formVersion, evidence: given })));

/** Throws for what is no evidence of a change, such as that of a check. */
export const decodeChangeEvidence = (bytes: Uint8Array): ChangeEvidence =>
  requireForm(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))).evidence;

export const scopedCheck = (verification: Verification, context: CheckContext): ScopedCheck => ({
  ...verification,
  checkersVersion,
  context,
});
