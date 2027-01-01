import { compileSchema } from "@quasit/core";

import { failureTaskState } from "../../saved/activate/effect/failure-task.js";
import { liveTasks } from "../../saved/activate/effect/live-tasks.js";
import type { Blocker } from "../../saved/activate/effect/reach.js";
import { situationOf } from "../../saved/activate/effect/situation.js";
import { decodeSettings, type SavedSettings } from "../../saved/activate/settings/form.js";
import type { Named } from "../../saved/link/members.js";
import type { Queryable } from "../../store/queryable.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { type ActivatedPair, activatedPair, heldSecrets, settingsRow } from "../../store/saved/operations/live.js";
import type { Notice } from "../failure-notifier.js";

export interface LiveReads {
  readonly reads: Queryable;
  /** The server's own tools, which tasks can be linked to. */
  readonly builtins: () => Promise<readonly Named[]>;
}

export interface Live {
  readonly activation: ActivatedPair;
  readonly settings: SavedSettings;
}

/** What is live, without a lock. What an activation selects never changes, but another can be live at once. */
export async function readLive({ reads }: LiveReads): Promise<Live> {
  const { liveId } = await readHeads(reads);
  const activation = await activatedPair(reads, liveId);
  return { activation, settings: decodeSettings(await settingsRow(reads, activation.settingsId)) };
}

/**
 * What keeps the failure task from being told, as far as it is known without asking any server. `notice_mismatch` is of
 * this notice alone. Whatever else there is keeps the task from being told of anything.
 */
export async function handlerBlockers(
  { reads, builtins }: LiveReads,
  { activation, settings }: Live,
  taskId: string,
  notice: Notice,
): Promise<readonly Blocker[]> {
  const tasks = await liveTasks(reads, activation.snapshotId, [taskId]);
  const situation = situationOf(settings, tasks, await builtins(), await heldSecrets(reads));
  const { faults } = failureTaskState(situation, taskId);
  if (faults.length > 0) {
    return faults.map(({ blocker }) => blocker);
  }
  // A task without a contract has a fault, so there is one here.
  const contract = tasks.get(taskId)?.contract;
  return contract && compileSchema(contract.input)(notice)
    ? []
    : [{ code: "notice_mismatch", kind: "task", id: taskId }];
}
