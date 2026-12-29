import * as api from "@quasit/api";

import { via } from "./client.js";

/** Published's tasks. */
export const listTasks = () => api.listTasks({ via });

/** The tasks with the changes of `body` laid over them. */
export const listOverlaidTasks = (body: api.OverlayBody) => api.listOverlaidTasks(body, { via });

export const listContracts = () => api.listContracts({ via });
