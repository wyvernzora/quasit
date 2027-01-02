import { useEffect, useReducer, useRef } from "react";

import { checkWorkspace, type OverlayBody } from "@quasit/api";

import { via } from "../api/client.js";

import { checker } from "./checker.js";
import type { DraftState } from "./store.js";
import type { DraftFiles } from "./server.js";

/** What a check or a test sends for the working state: the draft's files when it changes any, else nothing. */
export const overlayBody = (files: DraftFiles): OverlayBody =>
  files.size > 0 ? { overlay: Object.fromEntries(files) } : {};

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
  made.current ??= checker(sent => checkWorkspace(sent, { via }), render);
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
