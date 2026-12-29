import * as api from "@quasit/api";

import type { ContractsAnswer } from "../tasks/may-call.js";
import type { TasksAnswer } from "../tasks/entries.js";

import { via } from "./client.js";

/** Published's tasks. */
export const listTasks = (): Promise<TasksAnswer> => api.listTasks({ via });

/** The tasks with the changes of `body` laid over them. */
export const listOverlaidTasks = (body: api.OverlayBody): Promise<TasksAnswer> => api.listOverlaidTasks(body, { via });

export const listContracts = (): Promise<ContractsAnswer> => api.listContracts({ via });
