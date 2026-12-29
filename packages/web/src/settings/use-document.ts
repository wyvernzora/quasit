import { useEffect, useRef, useState } from "react";

import { describe, get, put } from "../api/client.js";
import type { Route } from "../routes/hashes.js";

import type { SettingsAnswer } from "./document.js";
import {
  mayRead,
  read,
  type ReadOutcome,
  reading,
  rereads,
  type WorkflowsState,
  type WriteOutcome,
  writing,
} from "./workflows-state.js";

const screens: readonly string[] = ["workflows", "tasks", "runs", "notifications", "connections", "draft"];

/** The screen in view when it is one that shows the settings document, so that opening each of them reads it again. */
export const settingsScreen = (view: Route["view"]) => (screens.includes(view) ? view : undefined);

/** What reads the settings again when it changes: that screen, and on the connections screen the page open. */
export function settingsKey(at: Pick<Route, "view" | "connection">) {
  const screen = settingsScreen(at.view);
  return screen === "connections" && at.connection !== undefined ? "connections/" + at.connection : screen;
}

/**
 * The settings document as the workflows, tasks, runs, notifications and connections screens, the draft's review and the
 * header's problems share it, so one request serves them all. It is read when the page loads, each time `screen`, a `settingsKey`, changes
 * to one of those screens or another connection's page, when another commit is shown, `round` counting those, since
 * its problems are judged against that commit's tasks, and on `reload`, never on a timer, and a stored write's answer
 * replaces it.
 */
export function useSettings(screen: string | undefined, round: number) {
  const [state, setState] = useState<WorkflowsState>({});
  const load = () =>
    get<SettingsAnswer>("/settings").then(
      (answer): ReadOutcome => {
        setState(previous => read(previous, { answer }));
        return { answer };
      },
      (error: unknown): ReadOutcome => {
        const outcome = { error: describe(error) };
        setState(previous => read(previous, outcome));
        return outcome;
      },
    );
  // `state` is this render's, so a reopen while a request is in flight starts none and answers nothing.
  const reload = () => {
    if (!mayRead(state)) {
      return undefined;
    }
    setState(reading);
    return load();
  };
  useReads(screen, round, mayRead(state), reload);
  /**
   * Write a whole document over the version it was read at and settle on what came of it. A stored document replaces
   * the one held; a `409 conflict` reads the document again and settles with that read; any other refusal keeps the
   * one held. A write the server did not answer may have been stored, so it reads the document again too and settles
   * with that read, so that what the caller enables next stands on what the server holds.
   */
  const write = (body: { readonly version: number; readonly settings: object }) => {
    setState(writing);
    return put<SettingsAnswer>("/settings", body).then(
      (answer): WriteOutcome => {
        setState({ answer });
        return { answer };
      },
      (error: unknown) => failedWrite(error, setState, load),
    );
  };
  return { state, write, reload };
}

/** When the document is read: as the page loads, each time `screen` or `round` changes. */
function useReads(screen: string | undefined, round: number, idle: boolean, reload: () => unknown) {
  // The first render reads whether or not the view is open, since the header shows the problems from the start. After
  // it, failed or not, only opening a screen that shows the document reads it, or another commit.
  const first = useRef(true);
  useEffect(() => {
    if (screen !== undefined || first.current) {
      reload();
    }
    first.current = false;
  }, [screen]);
  // A request in flight may answer for the round before, so this waits for it.
  const readAt = useRef(round);
  useEffect(() => {
    if (readAt.current !== round && idle) {
      readAt.current = round;
      reload();
    }
  }, [round, idle]);
}

/**
 * A write that failed, settled: a `409 conflict` or a write not answered reads the document again and settles only
 * with that read, any other refusal at once with the document held.
 */
export function failedWrite(
  error: unknown,
  setState: (update: (state: WorkflowsState) => WorkflowsState) => void,
  load: () => Promise<ReadOutcome>,
): WriteOutcome | Promise<WriteOutcome> {
  const outcome = { error };
  setState(previous => ({ answer: previous.answer, ...(rereads(outcome) && { busy: "reading" as const }) }));
  if (!rereads(outcome)) {
    return outcome;
  }
  return load().then(after => ({ error, reread: after }));
}

export type SettingsStore = ReturnType<typeof useSettings>;
