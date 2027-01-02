import { vi } from "vitest";

import type { SavedFailure, SavedWorkspace, WorkspaceHeads } from "@quasit/api/internal";

/** The heads of an installation in which little has happened, but for what is given. */
export const headsOf = (given: Partial<WorkspaceHeads> = {}): WorkspaceHeads => ({
  ...{ installationId: "here", restoreEpoch: "1", draftId: "d1", liveId: "a1" },
  ...{ draftSeq: "1", codeSeq: "1", labelSeq: "1", visibleSeq: "1", ...given },
});

export const workspaceOf = (
  heads: Partial<WorkspaceHeads> = {},
  given: Partial<SavedWorkspace> = {},
): SavedWorkspace => ({
  ...{ heads: headsOf(heads), requestWindow: "window", liveSnapshotId: "s1", settingsId: "c1" },
  ...{ sets: [{ setId: "ops", name: "ops" }], capabilities: { save: true, check: true }, draftCheck: "checked" },
  ...{ connections: { isUnread: false, unbuilt: [] }, runs: { state: "running" }, ...given },
});

/** The code that the API gives with each status. */
const codes: Readonly<Record<number, SavedFailure["code"]>> = {
  ...{ 400: "invalid", 403: "forbidden", 404: "not_found", 409: "conflict", 410: "expired", 413: "limit" },
  ...{ 415: "unsupported_media_type", 422: "rejected", 500: "internal", 503: "unavailable", 504: "timeout" },
};

/** A refusal in the form of the API. */
export const refusal = (status: number, reason?: string): Response =>
  Response.json({ code: codes[status], reason }, { status });

/** Have `fetch` answer each path by what it is given, with the text of the body. Answers a page loaded afresh. */
export function savedApi(answers: Readonly<Record<string, (body: string) => Response | Promise<Response>>>) {
  vi.resetModules();
  vi.stubGlobal("fetch", async (path: string, { body }: { readonly body?: string }) => {
    const answer = answers[path];
    if (!answer) {
      throw new Error("Nobody answers " + path);
    }
    return answer(body ?? "");
  });
}
