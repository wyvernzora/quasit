import { type Situation, situationOf } from "../../../src/saved/activate/effect/situation.js";
import type { LiveTask, LiveTasks } from "../../../src/saved/activate/effect/live-tasks.js";
import type { SavedSettings } from "../../../src/saved/activate/settings/form.js";
import { storedTask } from "../../../src/saved/check/stored-task.js";
import type { Named } from "../../../src/saved/link/members.js";
import { decodeProduct } from "../../../src/saved/prepare/product.js";

import { type GivenTask, selection } from "./selections.js";

/** The tasks of a snapshot, each under its name as its ID, all of them read. */
export function liveTasksOf(given: Readonly<Record<string, GivenTask>>): LiveTasks {
  const { subject, tasks } = selection({ tasks: given });
  const records = new Map<string, (typeof tasks)[number]>(tasks.map(record => [record.id, record]));
  return new Map(
    subject.tasks.map((member): [string, LiveTask] => {
      const record = records.get(member.id);
      const tools = (record && storedTask(record.authored, member)?.tools) ?? null;
      const { driver, abi, product } = member;
      const contract =
        record?.product && product
          ? decodeProduct(record.product, { driver: driver as "typescript", abi, digest: product }).contract
          : undefined;
      return [member.id, { ...member, name: member.id, tools, ...(contract && { contract }) }];
    }),
  );
}

export const situation = (
  settings: SavedSettings,
  tasks: Readonly<Record<string, GivenTask>>,
  held: readonly string[] = [],
  builtins: readonly Named[] = [],
): Situation => situationOf(settings, liveTasksOf(tasks), builtins, held);
