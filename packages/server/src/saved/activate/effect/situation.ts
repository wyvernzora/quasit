import type { ObjectId } from "../../identity/ids.js";
import type { LinkedTask, Named } from "../../link/members.js";
import { type Projection, projectSet } from "../../link/project.js";
import type { SavedConnection, SavedSettings } from "../settings/form.js";

import type { LiveTask, LiveTasks } from "./live-tasks.js";

/** The live tasks under one settings: those that are in force, or those that are proposed. */
export interface Situation {
  readonly settings: SavedSettings;
  readonly tasks: LiveTasks;
  readonly connections: ReadonlyMap<string, SavedConnection>;
  /** The names of the secrets that have a value. */
  readonly held: ReadonlySet<string>;
  readonly projections: ReadonlyMap<string, Projection>;
}

/** A task without a product or whose bindings were not read has none of either here, and is never taken for whole. */
const linkedTask = ({ id, version, digest, product, tools }: LiveTask): LinkedTask => ({
  ...{ id, version, authored: digest },
  product: product ?? ("" as LinkedTask["product"]),
  tools: tools ?? [],
});

function projectionsOf(tasks: LiveTasks, builtins: readonly Named[], connections: readonly Named[]) {
  const projected = projectSet({ tasks: [...tasks.values()].map(linkedTask), builtins, connections });
  return new Map<string, Projection>(projected.map(projection => [projection.id, projection]));
}

export function situationOf(
  settings: SavedSettings,
  tasks: LiveTasks,
  builtins: readonly Named[],
  held: Iterable<string>,
): Situation {
  return {
    settings,
    tasks,
    connections: new Map<ObjectId, SavedConnection>(settings.connections.map(one => [one.id, one])),
    held: new Set(held),
    projections: projectionsOf(tasks, builtins, settings.connections),
  };
}
