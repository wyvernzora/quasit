import { setImmediate as nextTurn } from "node:timers/promises";

import type { TaskRevision, ToolBinding } from "@quasit/core";

import type { SelectedTask } from "../../durable/admission/selectors.js";
import { storedProduct } from "../check/content/tasks.js";
import { preparationAbis } from "../prepare/product.js";
import type { ProvenTask, ProvenTasks } from "../read/proof.js";
import { RunRefusal } from "../read/refusal.js";

/** Refuse a run that reaches a task which a server with these drivers cannot open. It reads nothing. */
export function refuseUnopened(tasks: readonly SelectedTask[], drivers: readonly string[]) {
  const abis = new Map<string, string>(Object.entries(preparationAbis));
  for (const { driver, abi } of tasks) {
    if (!drivers.includes(driver)) {
      throw new RunRefusal("unknown_driver");
    }
    if (abi !== abis.get(driver)) {
      throw new RunRefusal("unknown_abi");
    }
  }
}

/** The tools of a task in its own order, each leading to what its link led to when the run was admitted. */
function toolsOf({ selected, written }: ProvenTask): ToolBinding[] {
  const names = new Map(selected.bindings.map(({ alias, name }) => [alias, name]));
  return written.tools.flatMap(({ link, ...binding }) => {
    const target = names.get(binding.alias);
    return link.target.kind === "unresolved" || target === undefined ? [] : [{ ...binding, target }];
  });
}

function openedTask({ selected, written, product: bytes }: ProvenTasks["tasks"][number]): TaskRevision {
  const product = storedProduct(bytes, selected, written);
  if (!product) {
    throw new RunRefusal("damaged_record");
  }
  const { driver, contract, artifact } = product;
  const manifest = { name: selected.name, driver, ...contract, tools: toolsOf({ selected, written }) };
  return { revision: selected.version, manifest, artifact };
}

/** The tasks as core carries them out, in the same order. The name and the version that were selected tell them apart. */
export async function openedTasks(tasks: ProvenTasks["tasks"]): Promise<readonly TaskRevision[]> {
  const opened: TaskRevision[] = [];
  for (const task of tasks) {
    opened.push(openedTask(task));
    // Each can take a while to decode, and the server has other work.
    await nextTurn();
  }
  return opened;
}
