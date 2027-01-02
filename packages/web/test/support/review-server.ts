import { vi } from "vitest";

import type { Examination, ReviewView } from "@quasit/api/internal";

import type { NamedTask } from "../../src/saved/members.js";

import { headsOf, savedApi, workspaceOf } from "./saved-api.js";

const json = (body: object) => Response.json(body);

/** What an examination shows of a Draft in which one task is new, but for what is given. */
export const viewOf = (given: Partial<ReviewView> = {}): ReviewView => ({
  review: {
    ...{ reviewId: "v1", operation: "publication", snapshotId: "d1", draftSeq: "1", targetId: null },
    ...{ liveId: "a1", settingsId: "c1", expiresAt: Date.now() + 3_600_000 },
  },
  changes: {
    tasks: [{ taskId: "t1", before: null, after: "1", fields: [] }],
    ...{ cases: [], callers: [], unselected: [], names: [{ taskId: "t1", name: "route" }] },
  },
  ...{ cases: [], automations: { changed: [], broken: [], blocked: [] }, required: [], acknowledged: [] },
  notRequired: 0,
  ...given,
});

export const itemOf = (itemId: string): ReviewView["required"][number] => ({
  ...{ itemId, taskId: "t1", alias: itemId, connectionId: "mail", tool: "send-" + itemId },
  ...{ contract: "0", basis: "pinned" },
});

const used: Examination = { state: "activated", activationId: "a2" };

type Answer = () => Response | Promise<Response>;

/**
 * A server with one Draft to review, whose first openings, examinations and publication are answered as given. Once it
 * is `published`, the first review made what is live.
 */
export function reviewServer({ openings = [], looks = [], view = viewOf(), publish }: Partial<Given> = {}) {
  const server = {
    ...{ asked: [] as string[], draftId: "d1", opened: 0, published: false, codeSeq: "2", labelSeq: "1" },
    /** What each review is of: a publication, or the activation to go back to. */
    reviewed: [] as string[],
    views: new Map<string, ReviewView>(),
    tasks: [] as NamedTask[],
    live: [] as NamedTask[],
  };
  const made = () => server.published && { liveId: "a2", codeSeq: server.codeSeq };
  const heads = () => headsOf({ draftId: server.draftId, labelSeq: server.labelSeq, ...made() });
  const answers: Record<string, (body: string) => Response | Promise<Response>> = {
    "/v2/workspace": () => json(workspaceOf(heads())),
    "/v2/workspace/read": body => {
      const isLive = "activationId" in (JSON.parse(body) as object);
      const snapshotId = isLive ? "s1" : server.draftId;
      const tasks = isLive ? server.live : server.tasks;
      return json({ heads: heads(), snapshotId, tasks, cases: [], list: { tasks, cases: [] } });
    },
    "/v2/reviews": async body => {
      const { operation, targetId = null } = JSON.parse(body) as Pick<ReviewView["review"], "operation"> & {
        targetId?: string;
      };
      await openings.shift()?.();
      server.opened += 1;
      server.reviewed.push(targetId ?? operation);
      const reviewId = "v" + String(server.opened);
      const ofTarget = targetId === null ? { snapshotId: server.draftId } : { snapshotId: "s0", draftSeq: null };
      const review = { ...view.review, ...ofTarget, reviewId, operation, targetId };
      server.views.set(reviewId, { ...view, review });
      const settled = { state: "completed", requestId: "", isOpen: true, activationId: null, heads: heads() };
      return json({ ...settled, result: review });
    },
    "/v2/activations": () => publish?.(server) ?? json({}),
    "/v2/receipts/lookup": () =>
      server.published
        ? json({ state: "completed", requestId: "", result: { reviewId: "v1", codeSeq: "2" }, heads: heads() })
        : json({ state: "unseen", requestId: "" }),
  };
  for (const reviewId of ["v1", "v2", "v3"]) {
    answers[`/v2/reviews/${reviewId}/examine`] = () =>
      looks.shift()?.() ??
      json(server.published && reviewId === "v1" ? used : { state: "finished", view: server.views.get(reviewId) });
    answers[`/v2/reviews/${reviewId}/acknowledgements`] = body =>
      json({ state: "acknowledged", acknowledged: (JSON.parse(body) as { itemIds: string[] }).itemIds });
  }
  savedApi(answers);
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
    server.asked.push(path);
    return fetch(path, init);
  });
  vi.stubGlobal("location", { hash: "#draft" });
  return server;
}

interface Given {
  /** What the server does before it answers, be it that it never does. */
  readonly openings: (() => Promise<unknown>)[];
  readonly looks: Answer[];
  readonly view: ReviewView;
  readonly publish: (server: { published: boolean }) => Response | Promise<Response>;
}
