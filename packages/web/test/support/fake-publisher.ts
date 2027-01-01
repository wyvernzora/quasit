import { vi } from "vitest";

/** What a request comes to: an answer with its status, or none at all. */
type Outcome = { readonly status: number; readonly body?: unknown } | "no answer";

/** The draft as `GET /draft` answers it. */
interface HeldDraft {
  readonly version: number;
  readonly base: string;
  readonly overlay: Readonly<Record<string, string | null>>;
}

/**
 * A server that keeps a draft, as `fetch` for the page's modules. A write waits in `writes` for the test. Reads are
 * answered at once with `draft` and `commit` as they are then: a read of the draft with the next of `draftReads` first,
 * if any.
 */
export function fakePublisher(draft: HeldDraft) {
  const server = {
    draft,
    commit: draft.base,
    draftReads: [] as Outcome[],
    requests: [] as string[],
    writes: [] as { readonly settle: (outcome: Outcome) => void }[],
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
    if (request === "PUT /draft") {
      server.writes.push({ settle });
    } else if (request === "GET /draft") {
      settle(server.draftReads.shift() ?? { status: 200, body: server.draft });
    } else {
      settle(answerCommit());
    }
    return promise;
  });
  return server;
}
