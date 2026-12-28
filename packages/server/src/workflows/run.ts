import { codes } from "@quasit/core";

import type { Deployed } from "../connections/problems.js";
import type { Scheduler } from "../triggers/scheduler.js";
import type { Requested } from "../triggers/request.js";

import { workflowTrigger, WorkflowProblem } from "./check.js";
import type { WorkflowGate } from "./gate.js";

/** What asking a workflow to tick once came to: a code it was refused with, the rule it breaks, or its tick. */
export type RunOnce = string | { invalid: string } | { ticking: Promise<Requested> };

/**
 * Tick the workflow with this ID once now, as its trigger ticks, whether it is switched on or off. It is looked up in
 * the settings the server runs on and checked by the rules of an enabled workflow over the tasks the server runs now,
 * in the queue that settings writes and pulls share, so neither changes either while it is weighed. The tick itself
 * runs outside the queue, where a settings write that changes or removes the workflow cancels it.
 */
export function workflowRun(
  gate: Pick<WorkflowGate, "queue" | "workflows">,
  deployed: () => Promise<Deployed>,
  scheduler: () => Pick<Scheduler, "request">,
) {
  return (id: string) =>
    gate.queue.run(async (): Promise<RunOnce> => {
      if (!gate.workflows().some(workflow => workflow.id === id)) {
        return "not_found";
      }
      const found = await deployed().catch(() => undefined);
      if (!found) {
        return codes.unavailable;
      }
      const index = gate.workflows().findIndex(workflow => workflow.id === id);
      const workflow = gate.workflows()[index];
      if (!workflow) {
        return "not_found";
      }
      let trigger;
      try {
        trigger = workflowTrigger(found.tasks, workflow, "/settings/workflows/" + String(index));
      } catch (problem) {
        if (!(problem instanceof WorkflowProblem)) {
          throw problem;
        }
        return { invalid: problem.message };
      }
      const ticking = scheduler().request(trigger);
      return typeof ticking === "string" ? ticking : { ticking };
    });
}
