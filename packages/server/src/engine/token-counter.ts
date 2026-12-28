import { codes, QuasitError, type RunEvent, type RunStore } from "@quasit/core";

import { pendingWork } from "../server/pending-work.js";
import type { LogEntry } from "../triggers/run.js";

import { closeCall, type OpenCalls, openCall } from "./open-calls.js";
import type { TokensKeeper } from "./token-counts.js";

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
      openCall(runs, runId, event);
      return;
    }
    if (event.type !== "finished") {
      return;
    }
    const call = closeCall(runs, runId, event);
    if (call) {
      pending.track(keeper.add(event.at, call.name, call.tokens).catch(failed));
    }
  }
  const counted = watchedStore(store, {
    appended(runId, event) {
      try {
        look(runId, event);
      } catch (error) {
        failed(error);
      }
    },
    refused(runId) {
      runs.delete(runId);
    },
  });
  return { store: counted, drain: pending.drain };
}

interface AppendWatch {
  appended(runId: string, event: RunEvent): void;
  refused(runId: string): void;
}

/** `store`, telling `watch` of each event once the store has accepted it, and of each append it refused. */
function watchedStore(store: RunStore, watch: AppendWatch): RunStore {
  return {
    create: header => store.create(header),
    append(runId, event) {
      const refused = (error: unknown) => {
        watch.refused(runId);
        throw error;
      };
      let appended: Promise<void>;
      try {
        appended = store.append(runId, event);
      } catch (error) {
        return refused(error);
      }
      return appended.then(() => {
        watch.appended(runId, event);
      }, refused);
    },
    list: () => store.list(),
    read: runId => store.read(runId),
    interruptUnfinished: () => store.interruptUnfinished(),
  };
}
