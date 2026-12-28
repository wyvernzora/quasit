import type { RunSummary } from "../api/client.js";
import { runHash, workflowHash } from "../routes/hashes.js";
import { shortRun, startedText } from "../runs/words.js";
import type { Problem, Workflow } from "../settings/document.js";
import { shortName } from "../tasks/sets.js";

/** A row of the Notifications screen: a failed run or a problem, as the design's grid lays it out. */
export interface AttentionRow {
  readonly key: string;
  readonly problem: boolean;
  readonly kind: string;
  readonly subject: string;
  readonly detail: string;
  readonly when: string;
  readonly open?: { readonly text: string; readonly href: string };
}

/** A failed run's row, its detail as read from its trace. */
export function runRow(run: RunSummary, detail: string, now: number): AttentionRow {
  const short = shortRun(run.runId);
  const at = startedText(run.startedAt, now);
  return {
    key: "run " + run.runId,
    problem: false,
    kind: "Failed run",
    subject: short + " of " + shortName(run.task),
    detail,
    when: run.workflow ? run.workflow.name + ", " + at : at,
    open: { text: "Open run " + short, href: runHash(run.runId) },
  };
}

const connections = "/settings/connections/";
const workflowsAt = "/settings/workflows/";
const under = (path: string, at: string) => path === at || path.startsWith(at + "/");

/** What a problem is about, by its path: its kind, its subject and where it is opened, when it has a page. */
function about(path: string, workflows: readonly Workflow[]): Pick<AttentionRow, "kind" | "subject" | "open"> {
  if (path.startsWith(connections)) {
    const name = path.slice(connections.length).split("/")[0] ?? "";
    if (name === "") {
      return { kind: "Problem: connection", subject: "—" };
    }
    const href = "#connections/" + encodeURIComponent(name);
    return { kind: "Problem: connection", subject: name, open: { text: "Open " + name, href } };
  }
  if (path.startsWith(workflowsAt)) {
    const index = /^(\d+)(?:\/|$)/.exec(path.slice(workflowsAt.length))?.[1];
    const workflow = index === undefined ? undefined : workflows[Number(index)];
    if (workflow === undefined) {
      return { kind: "Problem: workflow", subject: "—" };
    }
    const href = workflowHash(workflow.id, "config");
    return { kind: "Problem: workflow", subject: workflow.name, open: { text: "Open " + workflow.name, href } };
  }
  if (under(path, "/settings/server/onFailure")) {
    return {
      kind: "Problem: failure task",
      subject: "Task told about failures",
      open: { text: "Open Settings", href: "#settings" },
    };
  }
  if (under(path, "/workspace")) {
    return { kind: "Problem: workspace", subject: "The workspace" };
  }
  return { kind: "Problem: server", subject: "—" };
}

/** A problem's row: what it is about in the settings answer that listed it, the server's message, and "Now". */
export const problemRow = (problem: Problem, index: number, workflows: readonly Workflow[]): AttentionRow => ({
  key: "problem " + String(index),
  problem: true,
  ...about(problem.path, workflows),
  detail: problem.message,
  when: "Now",
});
