import type { PendingCheck } from "../../store/saved/draft/check.js";
import type { WorkspaceHeads } from "../../store/saved/draft/heads.js";
import type { SettledCommand } from "../../store/saved/receipts/store.js";
import type { Identity } from "../changes/protected.js";

import type { FailedPrecondition } from "./preconditions.js";
import type { SaveResult } from "./result.js";

/** Something the edits rest on was changed after what the author saw, though it can look the same again. */
export interface ChangedSince {
  readonly precondition: "unchanged";
  readonly guard: Identity | "whole draft";
  /** The sequence of the draft that the author saw, and that of the last change. */
  readonly expected: string;
  readonly actual: string;
}

/** Why a request was refused, whatever the draft holds. */
export type SaveRejection =
  /** The database is another installation, or was restored since the request was made. */
  | "installation"
  | "restoreEpoch"
  | "unauthorized"
  /** As for `SettledCommand`. The first says that the ID was used for something else. */
  | Exclude<SettledCommand["status"], "pending" | "finished">;

/** What a caller learns of a save. All but the state and the ID of the request is as it is now, except the result. */
export type SaveOutcome =
  | {
      readonly state: "completed";
      readonly requestId: string;
      readonly actor: string;
      readonly result: SaveResult;
      readonly heads: WorkspaceHeads;
      /** The check that nobody has finished, which can be of a later draft. */
      readonly check: PendingCheck | undefined;
    }
  | {
      readonly state: "conflict";
      readonly requestId: string;
      readonly failed: FailedPrecondition | ChangedSince;
      readonly heads: WorkspaceHeads;
    }
  | { readonly state: "pending"; readonly requestId: string; readonly heads: WorkspaceHeads }
  | { readonly state: "refused"; readonly requestId: string; readonly reason: SaveRejection }
  /** Other saves kept coming between. Nothing was stored, and the same request can be sent again. */
  | { readonly state: "busy"; readonly requestId: string };
