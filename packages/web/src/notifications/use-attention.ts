import { listPendingNotices } from "@quasit/api/internal";

import { via } from "../api/client.js";
import { readRun } from "../run/read.js";
import { settings } from "../saved/settings.js";
import { workspace } from "../saved/workspace.js";
import { dayStart } from "../runs/words.js";
import { liveName } from "../automations/change/faults.js";

import { readEndedRuns, unseenRuns } from "./attention.js";
import { detailReader, runDetail } from "./details.js";
import { readEachMinute } from "./each-minute.js";
import { problemsOf } from "./problems.js";
import { seen } from "./seen.js";
import { automationStates } from "./automation-states.js";

/** What the badge, the header's button and the Notifications screen share. */
export const endedRuns = readEachMinute(() => readEndedRuns(dayStart(Date.now())));
export const notices = readEachMinute(() => listPendingNotices({}, { via }));

/** How each run that the screen lists failed, where the list does not tell. */
export const details = detailReader(async runId => runDetail(await readRun(runId)));

/** The failed runs of today that are not marked as seen. */
export function useUnseenRuns() {
  const { value } = endedRuns.useSnapshot();
  const marked = seen.useSnapshot();
  return value ? unseenRuns(value, marked) : [];
}

/** What does not work, as far as the server told. */
export function useProblems() {
  const { value } = settings.useSnapshot();
  const states = automationStates.useSnapshot().value?.automations;
  const runs = workspace.useSnapshot().value?.runs;
  return problemsOf({ settings: value, states, notices: notices.useSnapshot().value, runs }, liveName);
}

/** How many things need attention: the failed runs and the problems. */
export const useAttentionCount = () => useUnseenRuns().length + useProblems().length;
