import { useEffect, useRef, useState } from "react";

import { describe, get, put } from "./api.js";
import type { Route } from "./route.js";
import type { SettingsAnswer } from "./settings.js";
import { mayRead, read, reading, rereads, type WorkflowsState, type WriteOutcome, writing } from "./workflows-state.js";

const screens: readonly string[] = ["workflows", "tasks", "runs"];

/** The screen in view when it is one that shows the settings document, so that opening each of them reads it again. */
export const settingsScreen = (view: Route["view"]) => (screens.includes(view) ? view : undefined);

/**
 * The settings document as the workflows, tasks and runs screens and the header's problems share it, so one request
 * serves them all. It is read when the page loads and each time `screen` becomes one of those screens, never on a
 * timer, and a stored write's answer replaces it.
 */
export function useSettings(screen: string | undefined) {
  const [state, setState] = useState<WorkflowsState>({});
  const load = () => {
    get<SettingsAnswer>("/settings").then(
      answer => {
        setState(previous => read(previous, { answer }));
      },
      (error: unknown) => {
        setState(previous => read(previous, { error: describe(error) }));
      },
    );
  };
  // `state` is this render's, so a reopen while a request is in flight starts none.
  const reload = () => {
    if (!mayRead(state)) return;
    setState(reading);
    load();
  };
  // The first render reads whether or not the view is open, since the header shows the problems from the start. After
  // it, failed or not, only opening a screen that shows the document reads it.
  const first = useRef(true);
  useEffect(() => {
    if (screen !== undefined || first.current) reload();
    first.current = false;
  }, [screen]);
  /**
   * Write a whole document over the version it was read at and settle on what came of it. A stored document replaces
   * the one held; a `409 conflict` reads the document again; any other refusal keeps the one held.
   */
  const write = (body: { readonly version: number; readonly settings: object }) => {
    setState(writing);
    return put<SettingsAnswer>("/settings", body).then(
      (answer): WriteOutcome => {
        setState({ answer });
        return { answer };
      },
      (error: unknown): WriteOutcome => {
        const outcome = { error };
        setState(previous => ({ answer: previous.answer, ...(rereads(outcome) && { busy: "reading" as const }) }));
        if (rereads(outcome)) load();
        return outcome;
      },
    );
  };
  return { state, write };
}

export type SettingsStore = ReturnType<typeof useSettings>;
