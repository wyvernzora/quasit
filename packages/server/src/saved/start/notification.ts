import type { Deciding } from "../../runs/notices/decide.js";
import type { ObjectId } from "../identity/ids.js";

import { admitStart } from "./admit.js";
import { prepareStart } from "./prepare.js";
import type { Admitting } from "./start.js";

/** The run that tells of a failure, as the decision of its notice takes one. */
export const notificationOf =
  (admitting: Admitting): Deciding["prepare"] =>
  async ({ runId, taskId, notice, live }) => {
    const prepared = await prepareStart(admitting, runId, { kind: "failure", taskId: taskId as ObjectId, notice });
    // What refuses it under another activation says nothing of this one, which the decision then finds to be replaced.
    if (prepared.state === "refused" && prepared.activationId === live.activationId) {
      return { blockers: prepared.refusals };
    }
    return {
      admit: async transaction => {
        const state =
          prepared.state === "ready" ? (await admitStart(transaction, admitting, prepared.run)).state : "changed";
        return state === "admitted" ? [] : [{ code: state, kind: "task", id: taskId }];
      },
    };
  };
