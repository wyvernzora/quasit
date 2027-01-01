import type { CheckFinding, SavedCheckReport } from "@quasit/api/internal";

import { counted } from "../draft/words.js";

import { brokenLine } from "./broken-words.js";
import { fieldWord } from "./field-words.js";
import type { Names } from "./names.js";
import type { Examined } from "./opened/store.js";

type TaskReport = SavedCheckReport["tasks"][number];

interface Found {
  readonly findings: readonly CheckFinding[];
  readonly omittedFindings: number;
}

const reportOf = (examined: Examined) => (examined.state === "unfinished" ? examined.report : undefined);

const errorCount = ({ tasks, cases, workspace }: SavedCheckReport) =>
  [...tasks, ...cases, workspace].reduce((sum, found) => sum + found.findings.length + found.omittedFindings, 0);

/** What the check came to: what it passed for, how many errors it found, or else that something stands against it. */
export function checkTitle(examined: Examined, changed: readonly string[]) {
  if (examined.state === "finished") {
    return "Check passed: no errors in " + changed.join(", ");
  }
  const { report, view } = examined;
  const errors = report ? errorCount(report) : 0;
  if (errors > 0) {
    return counted(errors, "error") + " in the check";
  }
  return view.workflows.broken.length > 0 ? "These changes break a workflow" : "The check did not pass";
}

/** A line for each finding, with where it is, and one for those that the server left out. */
function foundLines(where: string, { findings, omittedFindings }: Found) {
  const lines = findings.map(({ field, fixture, alias, line, message }) => {
    const part = fixture === undefined ? field && fieldWord(field) : "fixture " + String(fixture + 1);
    const place = [where, part, alias].filter(Boolean).join(", ");
    return "Error: " + place + (line === undefined ? "" : ":" + String(line)) + " " + message;
  });
  return omittedFindings > 0 ? [...lines, `${String(omittedFindings)} more in ${where}`] : lines;
}

/** What nobody can accept yet, since the server tells it apart from the findings only once there are none. */
const unaskedLines = ({ taskId, unresolved }: TaskReport, names: Names) =>
  unresolved.map(({ connectionId, tool }) => {
    const what = `${names.connection(connectionId)}/${tool} in ${names.task(taskId)}`;
    return what + " could not be asked for, and has to be accepted once the rest is right";
  });

/** A task without a finding of its own can still not be used. */
function faultLines(task: TaskReport, names: Names) {
  const name = names.task(task.taskId);
  const lines = foundLines(name, task);
  if (lines.length > 0) {
    return lines;
  }
  if (task.blockedBy.length > 0) {
    return [`${name} calls ${task.blockedBy.map(names.task).join(", ")}, which cannot be used`];
  }
  return task.isLocalComplete ? [] : [`Not all of ${name} could be checked`];
}

/** A line for each thing that stands against the candidate, which nobody can accept. */
export function blockerLines(examined: Examined, names: Names) {
  const report = reportOf(examined);
  const found = report
    ? [
        ...report.tasks.flatMap(task => faultLines(task, names)),
        ...report.cases.flatMap(one => foundLines("case " + names.case(one.caseId), one)),
        ...foundLines("the workspace", report.workspace),
        ...report.tasks.flatMap(task => unaskedLines(task, names)),
      ]
    : [];
  return [...found, ...examined.view.workflows.broken.map(rejection => brokenLine(rejection, names))];
}

/** That no cases were run, so that nobody takes the check for a test that passed. */
export const casesText = (unselected: readonly string[]) =>
  "No cases were run." +
  (unselected.length > 0 ? ` Nothing is known of the ${counted(unselected.length, "case")} of these tasks.` : "");
