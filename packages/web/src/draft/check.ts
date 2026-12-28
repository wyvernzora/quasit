import { useEffect, useReducer, useRef } from "react";

import { post } from "../api/client.js";
import type { CheckAnswer } from "../api/check.js";
import type { ReadStatus } from "../task/test-panel/run.js";

import { checker } from "./checker.js";
import type { DraftState } from "./store.js";
import type { DraftFiles } from "./server.js";

/** What a check or a test sends for the working state: the draft's files when it changes any, else nothing. */
export const overlayBody = (files: DraftFiles): { overlay?: Record<string, string | null> } =>
  files.size > 0 ? { overlay: Object.fromEntries(files) } : {};

/** Whether a test may start as the draft and the check stand, or which keeps it waiting. */
export type Readiness = ReadStatus | "draft reading" | "draft failed" | "draft unsaved" | "draft saving";

/**
 * Whether a test may start, or why not: first the draft, settled for what a test would send once it is read and
 * nothing of it is pending, its failures each in its own state; then, for a task that is checked, its `check`, current
 * only when it answered for exactly the text shown.
 */
export function testReadiness(
  { status, error: unread, saving, failure }: Pick<DraftState, "status" | "error" | "saving" | "failure">,
  check?: { readonly error?: string; readonly current: boolean },
): Readiness {
  if (status === "unread") {
    return unread === undefined ? "draft reading" : "draft failed";
  }
  if (failure !== undefined) {
    return "draft unsaved";
  }
  if (saving) {
    return "draft saving";
  }
  if (check?.error !== undefined) {
    return "failed";
  }
  return check === undefined || check.current ? "read" : "reading";
}

/** What a task's check wants: the working state's files, nothing on a server without drafts, none while unread. */
export const checkBody = ({ status, files }: Pick<DraftState, "status" | "files">) =>
  status === "unread" ? undefined : overlayBody(files);

/**
 * A task's check of the working state in the scope `key`, the commit or working tree: none until `key` is set; at once
 * when `key` changes or the draft is first read, and after typing pauses when its files change. Whether its answer is
 * current is decided for what is wanted as the caller renders, so that it is never one render late.
 */
export function useCheck(key: string | undefined, draft: Pick<DraftState, "status" | "files">) {
  const [, render] = useReducer((count: number) => count + 1, 0);
  const made = useRef<ReturnType<typeof checker>>(undefined);
  made.current ??= checker(body => post<CheckAnswer>("/check", body), render);
  const check = made.current;
  const before = useRef<{ key: string; status: string }>(undefined);
  const body = key === undefined ? undefined : checkBody(draft);
  const text = JSON.stringify(body);
  useEffect(() => {
    if (key === undefined) {
      return;
    }
    const last = before.current;
    before.current = { key, status: draft.status };
    check.want(body, last?.key === key && last.status === draft.status, key);
  }, [key, draft.status, text]);
  return { ...check.state(body, key), reload: check.reload, reread: check.reread };
}
