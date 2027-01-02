import { readSavedAutomationStates, type SavedAutomationStates } from "@quasit/api/internal";

import { via } from "../api/client.js";
import { workspace } from "../saved/workspace.js";
import { canPass } from "../automations/live/blockers.js";

import { readEachMinute } from "./each-minute.js";

/** Whether something else is live by now, or an automation waited for what can pass by itself. */
const isPast = ({ activationId, automations }: SavedAutomationStates) =>
  activationId !== workspace.snapshot().value?.heads.liveId ||
  automations.some(({ blockers }) => blockers.some(({ code }) => canPass(code)));

/** How each automation stands: what keeps it from running, when it runs next, and where its source is. */
export const automationStates = readEachMinute(() => readSavedAutomationStates({ via }), isPast);
