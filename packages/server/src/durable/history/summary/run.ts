import { type RunOrigin, runOrigins } from "@quasit/core";

import type { RunAttributes } from "../../records.js";
import type { RunMetadata } from "../metadata.js";

import { type Classification, classify, type RunFacts } from "./classification.js";

/** What a run was admitted as. A task or an automation that is renamed later keeps its old name here. */
export interface AdmissionLabels {
  readonly task?: string;
  readonly taskId?: string;
  readonly automation?: { readonly id: string; readonly name: string };
  readonly origin?: RunOrigin;
  readonly test?: true;
}

export interface ClassifiedRun extends Classification, AdmissionLabels {
  readonly id: string;
  /** The status as the library has it. */
  readonly rawStatus: string;
  /** Epoch milliseconds, as are the other times. When the run was accepted. */
  readonly createdAt: number;
  /** When the run was last taken off the queue. */
  readonly dequeuedAt?: number;
  /** When the run ended, if the library recorded it. */
  readonly completedAt?: number;
}

export function classifiedRun(run: RunMetadata, facts: RunFacts): ClassifiedRun {
  const { id, status, createdAt, dequeuedAt, completedAt, attributes } = run;
  return {
    ...admissionLabels(attributes),
    ...classify(run, facts),
    id,
    rawStatus: status,
    createdAt,
    ...(dequeuedAt !== undefined && { dequeuedAt }),
    ...(completedAt !== undefined && { completedAt }),
  };
}

function admissionLabels({ task, taskId, workflowId, workflowName, origin, test }: RunAttributes): AdmissionLabels {
  const knownOrigin = runOrigins.find(known => known === origin);
  return {
    ...(typeof task === "string" && { task }),
    ...(typeof taskId === "string" && { taskId }),
    ...(typeof workflowId === "string" &&
      typeof workflowName === "string" && { automation: { id: workflowId, name: workflowName } }),
    ...(knownOrigin && { origin: knownOrigin }),
    ...(test === true && { test }),
  };
}
