import { ApiError, get, put } from "./api.js";

/** A draft's files by their paths from the workspace root: each one's text, or `null` for a deletion. */
export type DraftFiles = ReadonlyMap<string, string | null>;

/** The draft as last read or written: the version the server gave it, 0 while there is none, and its files. */
export interface DraftBase {
  readonly version: number;
  readonly overlay: DraftFiles;
}

/**
 * The one draft the console keeps, among those the server may keep for other tools. Only this module knows that the
 * server keeps drafts by name.
 */
const draftPath = "/drafts/console";

const missing = (error: unknown) => error instanceof ApiError && error.status === 404;
const refused = (error: unknown) => error instanceof ApiError && error.code === "publish_off";

/**
 * The draft as the server holds it, version 0 and no files when it holds none; or `off` on a server that keeps no
 * drafts, refusing the routes with `publish_off`, or, without them, answering `404` for the list as well.
 */
export async function readDraft(): Promise<DraftBase | "off"> {
  try {
    const answer = await get<{ readonly version: number; readonly overlay: Record<string, string | null> }>(draftPath);
    return { version: answer.version, overlay: new Map(Object.entries(answer.overlay)) };
  } catch (error) {
    if (refused(error)) return "off";
    if (!missing(error)) throw error;
  }
  try {
    await get("/drafts");
    return { version: 0, overlay: new Map() };
  } catch (error) {
    if (refused(error) || missing(error)) return "off";
    throw error;
  }
}

/** Replace the draft's whole file set, or create it with version 0; settles on the version the server gave it. */
export async function writeDraft(version: number, overlay: DraftFiles) {
  const answer = await put<{ readonly version: number }>(draftPath, { version, overlay: Object.fromEntries(overlay) });
  return answer.version;
}

/** Whether a write was refused because the draft changed or was made meanwhile: `409` `conflict`. */
export const isConflict = (error: unknown) => error instanceof ApiError && error.status === 409;
