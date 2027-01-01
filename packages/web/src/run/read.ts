import { readSavedRun, type ToldRun } from "@quasit/api/internal";

import { ApiError, via } from "../api/client.js";

/** What the server answers of a run that was deleted, and of one that never was. */
export const isNotThere = (error: unknown) => error instanceof ApiError && error.code === "not_found";

export const readRun = (runId: string): Promise<ToldRun | "gone"> =>
  readSavedRun(encodeURIComponent(runId), { via }).catch((error: unknown) => {
    if (isNotThere(error)) {
      return "gone" as const;
    }
    throw error;
  });
