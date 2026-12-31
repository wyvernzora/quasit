import { Ajv2020 } from "ajv/dist/2020.js";

import { authoredFields, caseTextFields } from "../commands/bounds.js";
import { unavailableReasons } from "../prepare/outcome.js";

import type { CheckFailure, CheckReport, CheckResult, Findings } from "./result.js";
import { requiredCases, requiredTasks } from "./scope.js";
import type { CheckSubject } from "./subject.js";

/** The most findings that a report lists of one task, of one case or of the workspace. */
export const maxFindings = 20;

export const maxMessage = 512;

/**
 * The most bytes of UTF-8 in the JSON text of a report. Half of the 16 MiB that a stored record may have, so that one
 * always fits beside what it is of. A larger one is not cut, but is no answer.
 */
export const maxReportBytes = 8 * 1024 * 1024;

export const fitsReport = (report: CheckReport) => Buffer.byteLength(JSON.stringify(report)) <= maxReportBytes;

/** What the checking process answers. The attempt tells an answer from one to an earlier check. */
export interface CheckAnswer {
  readonly attemptId: string;
  readonly report: CheckReport;
}

type Schema = Readonly<Record<string, unknown>>;

export const object = (properties: Record<string, Schema>, ...optional: string[]) => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter(name => !optional.includes(name)),
  additionalProperties: false,
});
export const list = (items: Schema) => ({ type: "array", items });
const text = (maxLength: number) => ({ type: "string", minLength: 1, maxLength });

const id = text(200);
const alias = text(64);
const position = { type: "integer", minimum: 1 };

const finding = object(
  {
    code: text(64),
    message: text(maxMessage),
    field: { enum: [...authoredFields, ...caseTextFields, "tools", "fixtures"] },
    alias,
    fixture: { type: "integer", minimum: 0 },
    line: position,
    column: position,
  },
  ...["field", "alias", "fixture", "line", "column"],
);
const findings = {
  findings: { ...list(finding), maxItems: maxFindings },
  omitted: { type: "integer", minimum: 0 },
};
const unresolved = object({
  alias,
  connection: id,
  tool: id,
  contract: { type: "string", pattern: "^[0-9a-f]{64}$" },
  basis: { enum: ["pinned", "same destination"] },
});
const task = object({
  taskId: id,
  isLocalComplete: { type: "boolean" },
  blockedBy: list(id),
  unresolved: list(unresolved),
  ...findings,
});

const isAnswer = new Ajv2020().compile<CheckAnswer>(
  object({
    attemptId: id,
    report: object({
      tasks: list(task),
      cases: list(object({ caseId: id, ...findings })),
      workspace: object(findings),
    }),
  }),
);

/** Whether each reported ID is there once, is one of `known`, and none of `required` is left out. */
function covers(reported: readonly string[], known: ReadonlySet<string>, required: readonly string[]) {
  const found = new Set(reported);
  return (
    found.size === reported.length && reported.every(one => known.has(one)) && required.every(one => found.has(one))
  );
}

const isCounted = ({ findings: listed, omitted }: Findings) => omitted === 0 || listed.length === maxFindings;

/** Nobody can have checked all of a task whose calls are not known. */
function isWithinReach(reports: CheckReport["tasks"], { tasks }: CheckSubject) {
  const unread = new Set(tasks.filter(({ calls }) => calls === null).map(({ id: taskId }) => taskId));
  return reports.every(({ taskId, isLocalComplete }) => !(isLocalComplete && unread.has(taskId)));
}

function isOfSubject({ tasks, cases, workspace }: CheckReport, subject: CheckSubject) {
  // One set for all tasks, since each names those that block it.
  const taskIds = new Set<string>(subject.tasks.map(({ id: taskId }) => taskId));
  const caseIds = new Set(subject.cases.map(({ id: caseId }) => caseId));
  return (
    covers(
      tasks.map(({ taskId }) => taskId),
      taskIds,
      requiredTasks(subject),
    ) &&
    covers(
      cases.map(({ caseId }) => caseId),
      caseIds,
      requiredCases(subject),
    ) &&
    tasks.every(({ blockedBy }) => covers(blockedBy, taskIds, [])) &&
    isWithinReach(tasks, subject) &&
    [workspace, ...tasks, ...cases].every(isCounted)
  );
}

/**
 * The report in what a process sent, or nothing if it is no answer to a check of this subject. One that leaves out a
 * task or a case of the scope, or a task that these reach, is none, so that a check that stopped half way cannot pass
 * for a whole one. What is reached is known from the subject, whatever the process says. Nor is one that is too large.
 */
export function reportIn(message: unknown, subject: CheckSubject): CheckReport | undefined {
  const isAnswered =
    isAnswer(message) &&
    message.attemptId === subject.attemptId &&
    isOfSubject(message.report, subject) &&
    fitsReport(message.report);
  return isAnswered ? message.report : undefined;
}

const failures: readonly string[] = [
  ...unavailableReasons,
  ...([
    "busy",
    "context_changed",
    "selection_too_large",
    "report_too_large",
    "damaged_record",
  ] satisfies CheckFailure[]),
];

const isFailure = new Ajv2020().compile<Extract<CheckResult, { state: "unavailable" }>>(
  object({ state: { const: "unavailable" }, attemptId: id, reason: { enum: failures } }),
);

/** The result in what a process sent, or nothing if it is of another state or no answer to a check of this subject. */
export function resultIn(message: unknown, subject: CheckSubject): CheckResult | undefined {
  const { attemptId } = subject;
  if (isFailure(message)) {
    return message.attemptId === attemptId ? message : undefined;
  }
  if (typeof message !== "object" || message === null || !("state" in message) || message.state !== "checked") {
    return undefined;
  }
  const { state, ...answer } = message;
  const report = reportIn(answer, subject);
  return report && { state, attemptId, report };
}
