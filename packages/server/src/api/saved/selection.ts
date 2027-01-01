import type { Hono } from "hono";

import type { ReadSelection, SelectionList, SelectionRead } from "@quasit/api/internal";

import type { MemberList } from "../../saved/selection/list.js";
import { readSelection, type SelectedMembers } from "../../saved/selection/read.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { failures } from "./failures.js";
import { bodyOf } from "./request.js";
import type { SavedServices } from "./services.js";
import { windowAfter } from "./workspace.js";

const body = bodyOf<ReadSelection>("ReadSelection");

export const wireTask = ({ id, version, tools, ...task }: SelectedMembers["tasks"][number]) => ({
  ...{ taskId: id, versionId: version, ...task },
  tools: [...tools],
});

const wireCase = ({ id, version, fixtures, ...one }: SelectedMembers["cases"][number]) => ({
  ...{ caseId: id, versionId: version, ...one },
  fixtures: [...fixtures],
});

const wireList = ({ tasks, cases, next }: MemberList, snapshotId: string): SelectionList => ({
  tasks: tasks.map(({ id, version, name, driver }) => ({ taskId: id, versionId: version, name, driver })),
  cases: cases.map(({ id, version, taskId, name }) => ({ caseId: id, versionId: version, taskId, name })),
  ...(next && { next: { snapshotId, kind: next.kind, id: next.id } }),
});

export function selectionRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/workspace/read";
  app.post(path, allowed(services, services.mayRead), async c => {
    const read = await readSelection(services.saving.reads, await body(services.reader, c));
    switch (read.state) {
      case "unknown":
        return refuse(c, failures.unknown);
      case "stale":
        return refuse(c, { ...failures.stale, heads: wireHeads(read.heads) });
      case "too large":
        return refuse(c, failures.selection_too_large);
      default: {
        const { heads, snapshotId, list, tasks, cases, absentNames } = read;
        return answer(c, {
          heads: wireHeads(heads),
          requestWindow: await windowAfter(services, c.var.principal, heads),
          snapshotId,
          ...(list && { list: wireList(list, snapshotId) }),
          tasks: tasks.map(wireTask),
          cases: cases.map(wireCase),
          absentNames: [...absentNames],
        } satisfies SelectionRead);
      }
    }
  });
  return [path, "POST"];
}
