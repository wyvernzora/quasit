import { readSavedWorkflowStates, type SavedWorkflowStates } from "@quasit/api/internal";

import { via } from "../api/client.js";
import { workspace } from "../saved/workspace.js";
import { canPass } from "../workflows/live/blockers.js";

import { readEachMinute } from "./each-minute.js";

/** Whether something else is live by now, or a workflow waited for what can pass by itself. */
const isPast = ({ activationId, workflows }: SavedWorkflowStates) =>
  activationId !== workspace.snapshot().value?.heads.liveId ||
  workflows.some(({ blockers }) => blockers.some(({ code }) => canPass(code)));

/** How each workflow stands: what keeps it from running, when it runs next, and where its source is. */
export const workflowStates = readEachMinute(() => readSavedWorkflowStates({ via }), isPast);
