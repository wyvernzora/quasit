import { ApiError, get, put } from "../api/client.js";

/** A draft's files by their paths from the workspace root: each one's text, or `null` for a deletion. */
export type DraftFiles = ReadonlyMap<string, string | null>;

/**
 * The draft as last read or written: the version the server gave it, 0 before its first write, the commit it was made
 * on, which for a draft without files is the deployed one, and its files.
 */
export interface DraftBase {
  readonly version: number;
  readonly base: string;
  readonly overlay: DraftFiles;
}

/** The last publish the server recorded: the commit it made and the version of the draft it published. */
export interface Publication {
  readonly commit: string;
  readonly version: number;
}

/** The draft as read, with its last publish when it had one. */
export interface DraftRead extends DraftBase {
  readonly published?: Publication;
}

/** A server that keeps no draft: one that refuses the route with `publish_off`, or, without it, answers `404`. */
const off = (error: unknown) => error instanceof ApiError && (error.status === 404 || error.code === "publish_off");

/** What `GET /draft` answers. */
interface DraftAnswer {
  readonly version: number;
  readonly base: string;
  readonly overlay: Readonly<Record<string, string | null>>;
  readonly published?: Publication;
}

/** The server's draft, which always exists, or `off` on a server that keeps none. */
export async function readDraft(): Promise<DraftRead | "off"> {
  try {
    const { overlay, ...draft } = await get<DraftAnswer>("/draft");
    return { ...draft, overlay: new Map(Object.entries(overlay)) };
  } catch (error) {
    if (off(error)) {
      return "off";
    }
    throw error;
  }
}

/** Replace the draft's whole file set over the version it was read at; settles on the draft as the server stored it. */
export async function writeDraft(version: number, overlay: DraftFiles): Promise<DraftBase> {
  const body = { version, overlay: Object.fromEntries(overlay) };
  const answer = await put<Pick<DraftBase, "version" | "base">>("/draft", body);
  return { version: answer.version, base: answer.base, overlay };
}

/**
 * Whether a write was refused because the draft changed meanwhile: `409` `conflict`, and not `409` `workspace_busy`,
 * which a publish or a pull under way answers and which changed nothing.
 */
export const isConflict = (error: unknown) => error instanceof ApiError && error.code === "conflict";
