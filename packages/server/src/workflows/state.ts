import type { JsonObject, TriggerStore } from "@quasit/core";

import type { Scheduler } from "../triggers/scheduler.js";

import { stateKey } from "./check.js";

/** What `GET /workflows/state` says of one workflow. Times are in milliseconds since the Unix epoch, as a run's are. */
export interface WorkflowState extends JsonObject {
  readonly id: string;
  /** When its last poll finished, absent before the first. */
  readonly polledAt?: number;
  /** The error code of its last poll, absent when that succeeded. */
  readonly error?: string;
  /** When the scheduler ticks it next, absent when it runs no trigger of it. */
  readonly nextAt?: number;
}

export type WorkflowStates = () => Promise<WorkflowState[]>;

/**
 * The state of each workflow of the settings the server runs on, in their order, from the trigger store and the
 * scheduler alone, so a read asks no connection and reads no task or run. A disabled or broken workflow runs no
 * trigger, so it has no `nextAt`, nor has any once the scheduler stops. A schedule keeps no state, so it is not read.
 * Rejects when the store cannot be read.
 */
export function workflowStates(
  workflows: () => readonly JsonObject[],
  store: TriggerStore,
  scheduler: () => Pick<Scheduler, "next">,
): WorkflowStates {
  return async () => {
    const listed = workflows().map(workflow => {
      const id = workflow.id as string;
      const { source } = workflow.trigger as { source: string };
      return { id, key: source === "schedule" ? undefined : stateKey(id, source) };
    });
    const stored = await Promise.all(
      listed.map(({ key }) => (key === undefined ? Promise.resolve(undefined) : store.get(key))),
    );
    // The timers are read after the store, so a poll that finished during the read has moved the next tick past it.
    return listed.map(({ id }, index) => {
      const nextAt = scheduler().next(id);
      const { polledAt, error } = stored[index] ?? {};
      return {
        id,
        ...(polledAt !== undefined && { polledAt }),
        ...(error !== undefined && { error }),
        ...(nextAt !== undefined && { nextAt }),
      };
    });
  };
}
