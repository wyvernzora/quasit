import type { RunAnswer } from "../../src/api/client.js";
import type { RunEvent } from "../../src/trace/call-tree.js";

/** A call of a test fixture's run: it answers `output` or fails with `error`. A task's call records a revision. */
export interface CallSpec {
  readonly id: string;
  readonly parent?: string;
  readonly name: string;
  readonly at: number;
  readonly task?: boolean;
  readonly mode?: string;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly error?: string;
}

/** A run as `GET /runs/<runId>` answers it: the starts of `calls` in their order, then their finishes. */
export function runOf(
  calls: readonly CallSpec[],
  status = "succeeded",
  runId = "7f3a9c2e-0000-4000-8000-000000000000",
) {
  const events: object[] = [];
  for (const call of calls) {
    events.push({
      type: "started",
      at: call.at,
      invocationId: call.id,
      ...(call.parent !== undefined && { parentId: call.parent }),
      name: call.name,
      driver: call.task === false ? "host" : "typescript",
      ...(call.task !== false && { revision: "r" }),
      ...(call.mode !== undefined && { mode: call.mode }),
      ...("input" in call && { input: { value: call.input } }),
    });
  }
  for (const call of calls) {
    events.push({
      type: "finished",
      at: call.at + 1,
      invocationId: call.id,
      status: call.error === undefined ? "succeeded" : "failed",
      ...("output" in call && { output: { value: call.output } }),
      ...(call.error !== undefined && { error: call.error }),
    });
  }
  const answer: RunAnswer = {
    run: { runId, task: calls[0]?.name ?? "t", startedAt: 0, status, origin: "request", test: true },
    events: events as RunEvent[],
  };
  return answer;
}
