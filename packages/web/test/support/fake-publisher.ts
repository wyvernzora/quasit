import { vi } from "vitest";

/** What a request comes to: an answer with its status, or none at all. */
export type Outcome = { readonly status: number; readonly body?: unknown } | "no answer";

/** The draft as `GET /draft` answers it. */
export interface HeldDraft {
  readonly version: number;
  readonly base: string;
  readonly overlay: Readonly<Record<string, string | null>>;
  readonly published?: { readonly commit: string; readonly version: number };
}

/** A request that waits for the test. */
export interface Waiting {
  readonly body: unknown;
  readonly settle: (outcome: Outcome) => void;
}

/**
 * A server that publishes a draft, as `fetch` for the page's modules. A publish waits in `publishes` for the test, and
 * so does a write in `writes`. Reads are answered at once with `draft` and `commit` as they are then: a read of the
 * draft with the next of `draftReads` first, if any. While `holdDraft` or `holdCommit`, such a read waits in `drafts` or
 * `commits` instead.
 */
export function fakePublisher(draft: HeldDraft) {
  const server = {
    draft,
    commit: draft.base,
    draftReads: [] as Outcome[],
    holdDraft: false,
    holdCommit: false,
    requests: [] as string[],
    publishes: [] as Waiting[],
    writes: [] as Waiting[],
    drafts: [] as Waiting[],
    commits: [] as Waiting[],
  };
  const answerCommit = () => ({ status: 200, body: { commit: server.commit } });
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    const request = (init?.method ?? "GET") + " " + path;
    server.requests.push(request);
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    const settle = (outcome: Outcome) => {
      if (outcome === "no answer") {
        reject(new TypeError("Failed to fetch"));
      } else {
        resolve(Response.json(outcome.body ?? {}, { status: outcome.status }));
      }
    };
    const waiting = {
      body: init?.body === undefined ? undefined : (JSON.parse(init.body as string) as unknown),
      settle,
    };
    if (request === "POST /draft/publish") {
      server.publishes.push(waiting);
    } else if (request === "PUT /draft") {
      server.writes.push(waiting);
    } else if (request === "GET /draft" && server.holdDraft) {
      server.drafts.push(waiting);
    } else if (request === "GET /draft") {
      settle(server.draftReads.shift() ?? { status: 200, body: server.draft });
    } else if (server.holdCommit) {
      server.commits.push(waiting);
    } else {
      settle(answerCommit());
    }
    return promise;
  });
  return server;
}
