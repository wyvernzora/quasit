import { vi } from "vitest";

/** The draft the fake server holds: its version and files, and the commit it was made on when not the deployed one. */
export interface Held {
  readonly version: number;
  readonly overlay: Readonly<Record<string, string | null>>;
  readonly base?: string;
}

/** A write the fake server took and has not answered yet. */
export interface Put {
  readonly body: Held;
  /** Answer it as the server does: stored on the version it holds, else `409`. */
  readonly answer: () => void;
  /** Refuse it with `status`, storing nothing. */
  readonly refuse: (status: number, code: string) => void;
  /** Leave it unanswered, the server having stored it when `applied`. */
  readonly drop: (applied: boolean) => void;
}

/** A read of the draft the fake server took and has not answered yet, answered with the draft as it held it then. */
export interface Read {
  readonly answer: () => void;
  readonly drop: () => void;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

/**
 * A server that keeps a draft, as `fetch` for the page's modules: clean at version 0 while it holds nothing, as a store
 * that has none answers, written by version as the server does, its versions from one sequence. Writes wait for the
 * test to answer them, or are answered at once while `auto`; reads are answered at once unless `holdReads`. `off`
 * makes it a server without a draft. `GET /commit` answers `commit`, the deployed one, which a draft is made on unless
 * `held` names another.
 */
export function fakeDrafts() {
  const server = {
    held: undefined as Held | undefined,
    commit: "c0",
    last: 0,
    auto: false,
    holdReads: false,
    off: false,
    puts: [] as Put[],
    reads: [] as Read[],
  };
  const store = (body: Held) => {
    if (body.version !== (server.held?.version ?? 0)) {
      return false;
    }
    server.held = { version: ++server.last, overlay: body.overlay };
    return true;
  };
  const read = (resolve: (response: Response) => void) => {
    const held = server.held;
    return () => {
      resolve(json({ base: server.commit, ...(held ?? { version: 0, overlay: {} }) }));
    };
  };
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    if (path === "/commit") {
      resolve(json({ commit: server.commit }));
    } else if (server.off || path !== "/draft") {
      resolve(json({ code: "not_found" }, 404));
    } else if (init?.method !== "PUT") {
      const answer = read(resolve);
      if (server.holdReads) {
        server.reads.push({
          answer,
          drop: () => {
            reject(new TypeError("Failed to fetch"));
          },
        });
      } else {
        answer();
      }
    } else {
      const body = JSON.parse(init.body as string) as Held;
      const put: Put = {
        body,
        answer: () => {
          resolve(
            store(body)
              ? json({ version: server.held?.version, base: server.commit })
              : json({ code: "conflict" }, 409),
          );
        },
        refuse: (status, code) => {
          resolve(json({ code }, status));
        },
        drop: applied => {
          if (applied) {
            store(body);
          }
          reject(new TypeError("Failed to fetch"));
        },
      };
      server.puts.push(put);
      if (server.auto) {
        put.answer();
      }
    }
    return promise;
  });
  return server;
}

/** Let every settled promise run its callbacks. */
export const settle = () => vi.advanceTimersByTimeAsync(0);
