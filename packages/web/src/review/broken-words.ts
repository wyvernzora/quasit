import type { Rejection } from "@quasit/api/internal";

import type { Names } from "./names.js";

/** What keeps a workflow from starting, by the codes that the API tells of one. */
const reasons: ReadonlyMap<string, string> = new Map([
  ["unknown_task", "there is no such task"],
  ["unprepared_task", "the server cannot run the code of the task"],
  ["broken_link", "the task calls something that is not there"],
  ["ambiguous_name", "two things that tasks can call have one name"],
  ["unknown_connection", "there is no such connection"],
  ["unknown_account", "the settings do not say whose account the connection uses"],
  ["missing_secret", "the secret of the connection has no value"],
  ["no_grant", "the connection does not let tasks call the tool"],
  ["notices_refused", "the task takes no notice of a failure"],
  ["input_without_items", "the input of the task has no items"],
  ["input_holds_items", "the workflow sets items, which only what starts it may do"],
  ["input_refused", "the task does not take the input that the workflow sets"],
  ["input_incomplete", "the workflow leaves out something that the task requires"],
  ["schedule_invalid", "the schedule is not valid, or never comes due"],
  ["source_without_items", "the output of the task that is polled has no list of items"],
]);

function aboutWhat({ kind, id, tool }: Rejection, names: Names) {
  if (id === undefined || kind === "workflow" || kind === "server") {
    return [];
  }
  const name = kind === "task" ? names.task(id) : kind === "connection" ? names.connection(id) : id;
  return [tool === undefined ? name : name + "/" + tool];
}

/** Why a workflow cannot start, with the name of what is at fault. A code that is not known here is told as it is. */
export function rejectionText(rejection: Rejection, names: Names) {
  const about = aboutWhat(rejection, names);
  return [(reasons.get(rejection.code) ?? rejection.code) + about.map(name => ` (${name})`).join("")].join("") + ".";
}

/** The workflow that a candidate breaks, and why. */
export const brokenLine = (rejection: Rejection, names: Names) =>
  `${names.workflow(rejection.workflowId ?? null)} could not start any more: ${rejectionText(rejection, names)}`;
