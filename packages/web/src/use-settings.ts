import { useEffect, useRef, useState } from "react";

import { describe, get, put, unanswered } from "./api.js";
import type { Route } from "./route.js";
import type { SettingsAnswer } from "./settings.js";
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

const screens: readonly string[] = ["workflows", "tasks", "runs", "notifications", "connections"];

/** The screen in view when it is one that shows the settings document, so that opening each of them reads it again. */
export const settingsScreen = (view: Route["view"]) => (screens.includes(view) ? view : undefined);

/** What reads the settings again when it changes: that screen, and on the connections screen the page open. */
export function settingsKey(at: Pick<Route, "view" | "connection">) {
  const screen = settingsScreen(at.view);
  return screen === "connections" && at.connection !== undefined ? "connections/" + at.connection : screen;
}

/**
 * The settings document as the workflows, tasks, runs, notifications and connections screens and the header's problems
 * share it, so one request serves them all. It is read when the page loads, each time `screen`, a `settingsKey`, changes
 * to one of those screens or another connection's page, and on `reload`, never on a timer, and a stored write's
 * answer replaces it.
 */
export function useSettings(screen: string | undefined) {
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
    if (!mayRead(state)) return undefined;
    setState(reading);
    return load();
  };
  // The first render reads whether or not the view is open, since the header shows the problems from the start. After
  // it, failed or not, only opening a screen that shows the document reads it.
  const first = useRef(true);
  useEffect(() => {
    if (screen !== undefined || first.current) void reload();
    first.current = false;
  }, [screen]);
  /**
   * Write a whole document over the version it was read at and settle on what came of it. A stored document replaces
   * the one held; a `409 conflict` reads the document again; any other refusal keeps the one held. A write the server
   * did not answer may have been stored, so it reads the document again too and settles with that read, so that what
   * the caller enables next stands on what the server holds.
   */
  const write = (body: { readonly version: number; readonly settings: object }) => {
    setState(writing);
    return put<SettingsAnswer>("/settings", body).then(
      (answer): WriteOutcome => {
        setState({ answer });
        return { answer };
      },
      (error: unknown): WriteOutcome | Promise<WriteOutcome> => {
        const outcome = { error };
        setState(previous => ({ answer: previous.answer, ...(rereads(outcome) && { busy: "reading" as const }) }));
        if (!rereads(outcome)) return outcome;
        const reread = load();
        return unanswered(error) ? reread.then(after => ({ error, reread: after })) : outcome;
      },
    );
  };
  return { state, write, reload };
}

export type SettingsStore = ReturnType<typeof useSettings>;
