import { useEffect, useState } from "react";

import { describe, get, put } from "./api.js";
import { type Settings, type SettingsAnswer, switchBody } from "./settings.js";
import {
  mayRead,
  read,
  reading,
  rereads,
  type WorkflowsState,
  type WriteOutcome,
  writing,
  written,
} from "./workflows-state.js";

/**
 * The settings document as the workflows view and the header's problems share it, so one request serves both. It is
 * read when the page loads, when the workflows view is opened and on Reload, never on a timer, and a switch's answer
 * replaces it.
 */
export function useSettings(active: boolean) {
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
  // The first render reads whether or not the view is open, since the header shows the problems from the start.
  useEffect(() => {
    if (active || state.answer === undefined) reload();
  }, [active]);
  const toggle = (answer: SettingsAnswer, id: string, enabled: boolean) => {
    if (!mayRead(state)) return;
    setState(writing);
    const settled = (outcome: WriteOutcome) => {
      setState(previous => written(previous, id, outcome));
      if (rereads(outcome)) load();
    };
    put<SettingsAnswer>("/settings", switchBody(answer, id, enabled)).then(
      stored => {
        settled({ answer: stored });
      },
      (error: unknown) => {
        settled({ error });
      },
    );
  };
  /**
   * Write a whole document over the version it was read at and settle on what came of it. A stored document replaces
   * the one held; a `409 conflict` reads the document again; any other refusal keeps the one held.
   */
  const write = (body: { readonly version: number; readonly settings: Settings }) => {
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
  return { state, reload, toggle, write };
}

export type SettingsStore = ReturnType<typeof useSettings>;
