import type { CheckFinding as WireFinding, SavedCheckReport } from "@quasit/api/internal";

import { type CheckFinding, type CheckReport, type Findings, taskVerdict } from "../../saved/check/result.js";

const wireFinding = ({ code, message, field, alias, fixture, line, column }: CheckFinding): WireFinding => ({
  ...{ code, message },
  ...(field !== undefined && { field }),
  ...(alias !== undefined && { alias }),
  ...(fixture !== undefined && { fixture }),
  ...(line !== undefined && { line }),
  ...(column !== undefined && { column }),
});

const wireFindings = ({ findings, omitted }: Findings) => ({
  findings: findings.map(wireFinding),
  omittedFindings: omitted,
});

type TaskReport = CheckReport["tasks"][number];

const wireTask = (task: TaskReport): SavedCheckReport["tasks"][number] => ({
  taskId: task.taskId,
  verdict: taskVerdict(task),
  isLocalComplete: task.isLocalComplete,
  blockedBy: [...task.blockedBy],
  unresolved: task.unresolved.map(({ alias, connection, tool, contract, basis }) => ({
    ...{ alias, connectionId: connection, tool, contract, basis },
  })),
  ...wireFindings(task),
});

/** Member by member, since what is stored can have more than an answer shows. */
export const wireReport = ({ tasks, cases, workspace }: CheckReport): SavedCheckReport => ({
  tasks: tasks.map(wireTask),
  cases: cases.map(({ caseId, ...found }) => ({ caseId, ...wireFindings(found) })),
  workspace: wireFindings(workspace),
});
