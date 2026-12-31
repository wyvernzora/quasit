import { Ajv2020 } from "ajv/dist/2020.js";

import type { ObjectId } from "../identity/ids.js";

import type { CheckReport, Findings } from "./result.js";
import type { CheckSubject } from "./subject.js";

/** The most findings that a report lists of one task, of one case or of the workspace. */
export const maxFindings = 20;

export const maxMessage = 512;

/** What the checking process answers. The attempt tells an answer from one to an earlier check. */
export interface CheckAnswer {
  readonly attemptId: string;
  readonly report: CheckReport;
}

type Schema = Readonly<Record<string, unknown>>;

const object = (properties: Record<string, Schema>, ...optional: string[]) => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter(name => !optional.includes(name)),
  additionalProperties: false,
});
const list = (items: Schema) => ({ type: "array", items });
const text = (maxLength: number) => ({ type: "string", minLength: 1, maxLength });

const id = text(200);
const alias = text(64);
const position = { type: "integer", minimum: 1 };

const finding = object(
  {
    code: text(64),
    message: text(maxMessage),
    field: { enum: ["source", "options", "tools"] },
    alias,
    line: position,
    column: position,
  },
  ...["field", "alias", "line", "column"],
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

/** The tasks that a report on the scope has to have. A check may look at more, but never at less. */
function requiredTasks({ scope, tasks }: CheckSubject): readonly ObjectId[] {
  switch (scope.kind) {
    case "review":
      return tasks.map(({ id: taskId }) => taskId);
    case "test":
      return [scope.root];
    case "save": {
      const { coverage } = scope;
      const asked = coverage === "all" ? undefined : new Set([...coverage.changed, ...coverage.callers]);
      return tasks.map(({ id: taskId }) => taskId).filter(taskId => asked?.has(taskId) ?? true);
    }
  }
}

function requiredCases({ scope, cases }: CheckSubject): readonly string[] {
  if (scope.kind === "review") {
    return cases.map(({ id: caseId }) => caseId);
  }
  return scope.kind === "test" && scope.caseId !== undefined ? [scope.caseId] : [];
}

/** Whether each reported ID is there once, is one of `known`, and none of `required` is left out. */
function covers(reported: readonly string[], known: readonly string[], required: readonly string[]) {
  const found = new Set(reported);
  const all = new Set(known);
  return found.size === reported.length && reported.every(one => all.has(one)) && required.every(one => found.has(one));
}

const isCounted = ({ findings: listed, omitted }: Findings) => omitted === 0 || listed.length === maxFindings;

function isOfSubject({ tasks, cases, workspace }: CheckReport, subject: CheckSubject) {
  const taskIds = subject.tasks.map(({ id: taskId }) => taskId);
  const caseIds = subject.cases.map(({ id: caseId }) => caseId);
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
    [workspace, ...tasks, ...cases].every(isCounted)
  );
}

/**
 * The report in what a process sent, or nothing if it is no answer to a check of this subject. One that leaves out a
 * task or a case of the scope is none, so that a check that stopped half way cannot pass for a whole one.
 */
export function reportIn(message: unknown, subject: CheckSubject): CheckReport | undefined {
  const isAnswered =
    isAnswer(message) && message.attemptId === subject.attemptId && isOfSubject(message.report, subject);
  return isAnswered ? message.report : undefined;
}
