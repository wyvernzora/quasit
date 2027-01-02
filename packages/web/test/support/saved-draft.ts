import type { SavedCase, SaveRequest, WorkspaceHeads } from "@quasit/api/internal";

import type { NamedTask } from "../../src/saved/members.js";

import { headsOf, refusal, savedApi, workspaceOf } from "./saved-api.js";

export const savedTask = ({ taskId = "t1", ...given }: Partial<NamedTask> = {}): NamedTask => ({
  ...{ taskId, versionId: taskId + "-1", name: "ops/route", driver: "typescript", source: "A", options: "{}" },
  ...{ description: "Routes", inputSchemaText: "{}", outputSchemaText: "{}", limitsText: "{}" },
  ...{ tools: [], setId: null, ...given },
});

export const savedCase = (given: Partial<SavedCase> = {}): SavedCase => ({
  ...{ caseId: "c1", versionId: "c1-1", taskId: "t1", name: "late", inputText: "{}", expectedOutputText: "{}" },
  ...{ fixtures: [], ...given },
});

interface DraftServer {
  readonly heads: WorkspaceHeads;
  readonly tasks: ReadonlyMap<string, NamedTask>;
  readonly put: (...changed: NamedTask[]) => void;
}

/** Take a save as the server does: none that changes nothing, and none over another version than the draft has. */
function saveTo(server: DraftServer, request: SaveRequest) {
  if (request.edits.some(edit => edit.op === "editTask" && Object.keys(edit).length < 3)) {
    return refusal(400);
  }
  if (request.versions.some(each => "taskId" in each && server.tasks.get(each.taskId)?.versionId !== each.versionId)) {
    return Response.json({ code: "conflict", reason: "stale", failed: { precondition: "version" } }, { status: 409 });
  }
  const changed = request.edits.flatMap(edit => {
    const task = edit.op === "editTask" ? server.tasks.get(edit.taskId) : undefined;
    const source = "source" in edit ? edit.source : undefined;
    if (!task || source === task.source) {
      return task ? [task] : [];
    }
    return [{ ...task, ...(source !== undefined && { source }), versionId: task.versionId + "+" }];
  });
  server.put(...changed);
  const result = { draftId: server.heads.draftId, tasks: changed };
  return Response.json({ state: "completed", requestId: request.requestId, result, heads: server.heads });
}
/** A server whose draft takes each save, or answers it with the next of `answers`, and whose live set is empty. */
export function draftServer(...tasks: NamedTask[]) {
  const server = {
    heads: headsOf(),
    tasks: new Map(tasks.map(task => [task.taskId, task])),
    saves: [] as SaveRequest[],
    answers: [] as ((request: SaveRequest) => Response | Promise<Response>)[],
    /** What each read of members waits for. */
    reading: Promise.resolve(),
    /** Have the draft hold these in place of what it has of them, as after a save of somebody else. */
    put: (...changed: NamedTask[]) => {
      changed.forEach(task => server.tasks.set(task.taskId, task));
      const next = String(Number(server.heads.visibleSeq) + 1);
      server.move({ draftId: "d" + next, draftSeq: next });
    },
    move: (given: Partial<WorkspaceHeads>) => {
      server.heads = { ...server.heads, visibleSeq: String(Number(server.heads.visibleSeq) + 1), ...given };
    },
    save: (request: SaveRequest) => saveTo(server, request),
  };
  savedApi({
    "/v2/workspace": () => Response.json(workspaceOf(server.heads)),
    "/v2/receipts/lookup": () => refusal(503),
    "/v2/draft/saves": body => {
      server.saves.push(JSON.parse(body) as SaveRequest);
      const request = JSON.parse(body) as SaveRequest;
      return server.answers.shift()?.(request) ?? server.save(request);
    },
    "/v2/workspace/read": async body => {
      await server.reading;
      const { activationId, list, taskIds } = JSON.parse(body) as Record<string, unknown> & { taskIds: string[] };
      const members = activationId === undefined ? [...server.tasks.values()] : [];
      const ofSet = { heads: server.heads, snapshotId: activationId === undefined ? server.heads.draftId : "s1" };
      return Response.json({
        ...{ ...ofSet, cases: [], tasks: list ? [] : members.filter(({ taskId }) => taskIds.includes(taskId)) },
        ...(list !== undefined && { list: { tasks: members, cases: [] } }),
      });
    },
  });
  return server;
}
