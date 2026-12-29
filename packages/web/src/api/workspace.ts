import * as api from "@quasit/api";

import type { ContractsAnswer } from "../tasks/may-call.js";
import type { TaskPlace, TasksAnswer } from "../tasks/entries.js";

import { via } from "./client.js";

/** The document has each task hold exactly one of `path` and `unlisted`, which its generated type does not say. */
type Listed = Omit<api.WorkspaceTasks, "tasks"> & { tasks: (Omit<api.ListedTask, "path" | "unlisted"> & TaskPlace)[] };

/** Published's tasks. */
export const listTasks = async (): Promise<TasksAnswer> => (await api.listTasks({ via })) as Listed;

/** The tasks with the changes of `body` laid over them. */
export const listOverlaidTasks = async (body: api.OverlayBody): Promise<TasksAnswer> =>
  (await api.listOverlaidTasks(body, { via })) as Listed;

export const listContracts = (): Promise<ContractsAnswer> => api.listContracts({ via });
