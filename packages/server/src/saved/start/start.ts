import type { Json, JsonObject } from "@quasit/core";

import type { DescribedTool } from "../../durable/admission/terms.js";
import type { Transaction } from "../../durable/admission/transaction.js";
import type { GivenAnswer, HeldAuthority } from "../../durable/frames/saved-run/body.js";
import type { KeyRing } from "../../durable/key-ring.js";
import type { Notice } from "../../runs/failure-notifier.js";
import type { Queryable } from "../../store/queryable.js";
import type { LeaseAcquisition } from "../../store/leases/acquisition.js";
import type { NewAdmission } from "../../store/saved/admitted/runs.js";
import type { TestMay } from "../admit/asked.js";
import type { Refusal } from "../admit/refusal.js";
import type { ExplicitScope } from "../check/queue.js";
import type { CheckRules } from "../check/rules.js";
import type { CheckEvidence } from "../check/run/evidence.js";
import type { ObjectId } from "../identity/ids.js";
import type { Preparation } from "../install/gates.js";

/** A test of one root in one snapshot, by the check that was made of just this test. */
export interface TestStart {
  readonly kind: "test";
  readonly snapshotId: string;
  readonly validationId: string;
  readonly root: ObjectId;
  readonly may: TestMay;
  /** A saved case, which has its own input and answers, or both of them. */
  readonly given:
    { readonly caseId: string } | { readonly input: JsonObject; readonly answers: readonly GivenAnswer[] };
}

/** What somebody can ask for. */
export type RequestedStart =
  | { readonly kind: "task"; readonly taskId: ObjectId; readonly input: JsonObject }
  /** What the schedule of the workflow would start, at once. */
  | { readonly kind: "workflow"; readonly workflowId: string }
  | TestStart;

/** What one run is to be started for. An actor is kept beside the run and told nowhere else. */
export type Start =
  | (RequestedStart & { readonly actor: string })
  | { readonly kind: "schedule"; readonly workflowId: string; readonly at: number }
  | ({
      readonly kind: "poll";
      readonly workflowId: string;
      readonly items: readonly Json[];
      /** As the store of leases answers them. */
      readonly claims: readonly LeaseAcquisition[];
    } & ({ readonly origin: "trigger" } | { readonly origin: "request"; readonly actor?: string }))
  | { readonly kind: "failure"; readonly taskId: ObjectId; readonly notice: Notice };

/** One of the server's own tools, under the ID that links have of it. */
export interface ServerTool {
  readonly id: ObjectId;
  readonly tool: DescribedTool;
}

/** What every run is admitted with, none of which comes from whoever asks for it. */
export interface Admitting {
  /** For what is read outside a transaction. */
  readonly reads: Queryable;
  readonly keys: KeyRing;
  /** That of the engine which is to execute the run. */
  readonly epoch: string;
  readonly tools: readonly ServerTool[];
  /** That of the live installation. */
  readonly gates: { readonly prepare: (gates: readonly string[]) => Pick<Preparation, "release"> | undefined };
  readonly contextOf: CheckRules["contextOf"];
}

/** The check that a test rests on, which has to hold until the test is admitted. */
export interface TestBasis {
  readonly evidence: CheckEvidence;
  readonly scope: ExplicitScope;
}

/** A run that only has to be compared with what is live, and then queued. */
export interface PreparedStart {
  readonly kind: Start["kind"];
  /** What was live when it was prepared. */
  readonly activationId: string;
  readonly admission: Omit<NewAdmission, "admittedAt">;
  readonly sealed: string;
  readonly authorities: readonly HeldAuthority[];
  /** The names of the secrets that the connections of the run need. */
  readonly secrets: readonly string[];
  /** Of `gateIds`. */
  readonly gates: readonly string[];
  /** The count is text, as Postgres has it. */
  readonly workflow: { readonly id: string; readonly action: string; readonly overlap: boolean } | null;
  readonly test: TestBasis | null;
  readonly queued: Parameters<Transaction["enqueue"]>[0] & { readonly appVersion: string };
}

export type Preparing =
  | { readonly state: "ready"; readonly run: PreparedStart }
  /** As things are under this activation. */
  | { readonly state: "refused"; readonly activationId: string; readonly refusals: readonly Refusal[] };
