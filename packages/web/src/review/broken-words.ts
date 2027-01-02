import type { Rejection } from "@quasit/api/internal";

import { sentence } from "../workflows/change/faults.js";

import type { Names } from "./names.js";

/** What is at fault, unless that is the workflow itself or the server. */
function nameIn({ kind, id }: Rejection, names: Names) {
  if (id === undefined || kind === "workflow" || kind === "server") {
    return undefined;
  }
  return kind === "task" ? names.task(id) : kind === "connection" ? names.connection(id) : id;
}

/** Why a workflow cannot start, with the name of what is at fault after it where the sentence does not have it. */
export function rejectionText(rejection: Rejection, names: Names) {
  const name = nameIn(rejection, names);
  const text = sentence(rejection.code, name, rejection.tool);
  return name === undefined || text.includes(name) ? text : text.replace(/\.$/, ` (${name}).`);
}

/** The workflow that a candidate breaks, and why. */
export const brokenLine = (rejection: Rejection, names: Names) =>
  `${names.workflow(rejection.workflowId ?? null)} could not start any more: ${rejectionText(rejection, names)}`;
