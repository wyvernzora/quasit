import { readSavedWorkflowStates } from "@quasit/api/internal";

import { via } from "../api/client.js";

import { readEachMinute } from "./each-minute.js";

/** How each workflow stands: what keeps it from running, and where its source is. */
export const workflowStates = readEachMinute(() => readSavedWorkflowStates({ via }));
