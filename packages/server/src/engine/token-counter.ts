import { codes, QuasitError, type RunEvent, type RunStore } from "@quasit/core";

import { pendingWork } from "../server/pending-work.js";
import type { LogEntry } from "../triggers/run.js";

import type { TokensKeeper } from "./token-counts.js";

/** The calls of one run still open, each invocation's name by its ID, and the ID of its root. */
interface OpenCalls {
  root?: string;
  readonly names: Map<string, string>;
}

/**
 * The run store with the model tokens of every call counted as its events are recorded. A `finished` event's `usage`
 * holds only that invocation's own tokens, since each call sums the usage its own driver reports and none of its
 * children's, so a nested call counts once, under its own name. An event is looked at only once the store has
 * accepted it, and the count is handed on without being waited for, so no append fails or waits for it. A count that
 * fails is logged as `tokens not counted` with its code and changes nothing else. `drain` resolves once every count
 * handed on has ended.
 */
export function countedRuns(store: RunStore, keeper: Pick<TokensKeeper, "add">, log: (entry: LogEntry) => void) {
  const runs = new Map<string, OpenCalls>();
  const pending = pendingWork();
  const failed = (error: unknown) => {
    const reason = error instanceof QuasitError ? error.code : codes.internal;
    log({ level: "error", msg: "tokens not counted", reason });
  };
  function look(runId: string, event: RunEvent) {
    if (event.type === "started") {
      const run = runs.get(runId) ?? { names: new Map<string, string>() };
      runs.set(runId, run);
      if (event.parentId === undefined) {
        run.root ??= event.invocationId;
      }
      run.names.set(event.invocationId, event.name);
      return;
    }
    if (event.type !== "finished") {
      return;
    }
    const run = runs.get(runId);
    const name = run?.names.get(event.invocationId);
    run?.names.delete(event.invocationId);
    if (run?.root === event.invocationId) {
      runs.delete(runId);
    }
    const tokens = event.usage?.totalTokens;
    if (name === undefined || typeof tokens !== "number" || !Number.isSafeInteger(tokens) || tokens <= 0) {
      return;
    }
    pending.track(keeper.add(event.at, name, tokens).catch(failed));
  }
  const counted: RunStore = {
    create: header => store.create(header),
    append(runId, event) {
      const refused = (error: unknown) => {
        runs.delete(runId);
        throw error;
      };
      let appended: Promise<void>;
      try {
        appended = store.append(runId, event);
      } catch (error) {
        return refused(error);
      }
      return appended.then(() => {
        try {
          look(runId, event);
        } catch (error) {
          failed(error);
        }
      }, refused);
    },
    list: () => store.list(),
    read: runId => store.read(runId),
    interruptUnfinished: () => store.interruptUnfinished(),
  };
  return { store: counted, drain: pending.drain };
}
