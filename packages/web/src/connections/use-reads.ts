import { useEffect, useRef, useState } from "react";

import { describe, get } from "../api/client.js";
import type { ContractsAnswer } from "../tasks/may-call.js";
import type { Outcome } from "../reads/poll-state.js";
import { publishedTasks } from "../tasks/working.js";
import type { SettingsStore } from "../settings/use-document.js";

import type { SecretsAnswer } from "./state.js";
import { readAll } from "./check.js";

/** One read: its latest answer, why the latest failed, and whether one is in flight. */
export interface Loaded<T> {
  readonly data?: T;
  readonly error?: string;
  readonly busy: boolean;
}

/**
 * A read that starts on `load` and answers what it came to. Only the latest read settles the state, so an
 * answer that a later read overtook is dropped; a failure keeps the answer before it.
 */
function useLoad<T>(read: () => Promise<T>) {
  const [state, setState] = useState<Loaded<T>>({ busy: false });
  const latest = useRef(0);
  const load = (): Promise<Outcome<T>> => {
    const request = ++latest.current;
    setState(previous => ({ ...previous, busy: true }));
    return read().then(
      data => {
        if (request === latest.current) {
          setState({ data, busy: false });
        }
        return { data };
      },
      (error: unknown) => {
        const outcome = { error: describe(error) };
        if (request === latest.current) {
          setState(previous => ({ ...previous, ...outcome, busy: false }));
        }
        return outcome;
      },
    );
  };
  return { ...state, load };
}

/**
 * What the connections screens read beside the settings: the secrets the server keeps, the tools a run could call now
 * with the connections that did not answer, and the tasks that bind them. They are read each time `opened` changes to
 * a value other than `undefined`, with the settings again on `refresh`, which answers what came of each, and without
 * them on `refreshRest`, for when a write's `409` has read the settings again already; never on a timer.
 */
export function useConnectionReads(settings: SettingsStore, opened: string | undefined) {
  const secrets = useLoad(() => get<SecretsAnswer>("/secrets"));
  const contracts = useLoad(() => get<ContractsAnswer>("/contracts"));
  const tasks = useLoad(publishedTasks);
  const refresh = () =>
    readAll({ settings: settings.reload, contracts: contracts.load, secrets: secrets.load, tasks: tasks.load });
  const refreshRest = () => {
    void secrets.load();
    void tasks.load();
    void contracts.load();
  };
  useEffect(() => {
    if (opened !== undefined) {
      refreshRest();
    }
  }, [opened]);
  return { secrets, contracts, tasks, refresh, refreshRest };
}

export type ConnectionReads = ReturnType<typeof useConnectionReads>;
