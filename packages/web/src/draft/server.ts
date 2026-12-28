import { ApiError, get, put } from "../api/client.js";

/** A draft's files by their paths from the workspace root: each one's text, or `null` for a deletion. */
export type DraftFiles = ReadonlyMap<string, string | null>;

/** The draft as last read or written: the version the server gave it, 0 before its first write, and its files. */
export interface DraftBase {
  readonly version: number;
  readonly overlay: DraftFiles;
}

/** A server that keeps no draft: one that refuses the route with `publish_off`, or, without it, answers `404`. */
const off = (error: unknown) => error instanceof ApiError && (error.status === 404 || error.code === "publish_off");

/** The server's draft, which always exists, or `off` on a server that keeps none. */
export async function readDraft(): Promise<DraftBase | "off"> {
  try {
    const answer = await get<{ readonly version: number; readonly overlay: Record<string, string | null> }>("/draft");
    return { version: answer.version, overlay: new Map(Object.entries(answer.overlay)) };
  } catch (error) {
    if (off(error)) {
      return "off";
    }
    throw error;
  }
}

/** Replace the draft's whole file set over the version it was read at; settles on the version the server gave it. */
export async function writeDraft(version: number, overlay: DraftFiles) {
  const answer = await put<{ readonly version: number }>("/draft", { version, overlay: Object.fromEntries(overlay) });
  return answer.version;
}

/**
 * Whether a write was refused because the draft changed meanwhile: `409` `conflict`, and not `409` `workspace_busy`,
 * which a publish or a pull under way answers and which changed nothing.
 */
export const isConflict = (error: unknown) => error instanceof ApiError && error.code === "conflict";
