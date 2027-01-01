import { inMemoryCatalog, type TaskCatalog } from "@quasit/core";

import type { Graph } from "../../durable/admission/graph.js";
import type { SavedRunBody } from "../../durable/frames/saved-run/body.js";
import type { Queryable } from "../../store/queryable.js";
import { provenTasks } from "../read/proof.js";
import { refusalIn } from "../read/refusal.js";
import type { ServerTool } from "../start/start.js";

import { openedTasks, refuseUnopened } from "./tasks.js";
import { refuseOtherTools, type SavedTerms, savedTerms } from "./terms.js";

/** What this server has to carry out a run with. */
export interface LoadingHost {
  readonly db: Queryable;
  /** The names of the task drivers. */
  readonly drivers: readonly string[];
  readonly tools: readonly ServerTool[];
}

/** What a run is carried out with, from its argument and the versions and settings that it names. */
export interface LoadedSavedRun extends SavedTerms {
  readonly tasks: TaskCatalog;
  readonly graph: Graph;
}

/**
 * Read all that a run is carried out with but its case. It looks up no name, setting or grant of
 * today, and compiles nothing.
 *
 * Rejects with a `RunRefusal` for what is wrong with this run alone. Any other rejection, as of a database that is
 * away, says nothing of it.
 */
export async function loadRun({ db, drivers, tools }: LoadingHost, body: SavedRunBody): Promise<LoadedSavedRun> {
  const { selectors } = body;
  refuseUnopened(selectors.tasks, drivers);
  refuseOtherTools(body, tools);
  try {
    const { settings, tasks } = await provenTasks(db, selectors);
    const reached = await openedTasks(tasks);
    const catalog = inMemoryCatalog(reached);
    const graph = { reached, tasks: (await catalog.snapshot()).tasks };
    return { tasks: catalog, graph, ...savedTerms(body, graph, settings) };
  } catch (error) {
    throw refusalIn(error) ?? error;
  }
}
