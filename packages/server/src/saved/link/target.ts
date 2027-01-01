import type { ToolBinding } from "@quasit/core";

import type { ObjectId } from "../identity/ids.js";

/** The exact thing that a reference leads to, whatever it is called now. */
export type Target =
  | { readonly kind: "task"; readonly id: ObjectId }
  | { readonly kind: "builtin"; readonly id: ObjectId }
  /** `tool` is the name that the connection's own server gives the tool. */
  | { readonly kind: "connection"; readonly id: ObjectId; readonly tool: string };

/**
 * A reference as it is saved. The spelling is the author's: it is shown and is part of the authored digest, and nothing
 * looks it up again.
 */
export interface Link {
  readonly spelling: string;
  readonly target: Target | { readonly kind: "unresolved" };
  readonly select?: never;
}

/** As it is stored and digested: a change here changes both. */
export type TargetTuple =
  | readonly [kind: "unresolved"]
  | readonly [kind: "task" | "builtin", id: ObjectId]
  | readonly [kind: "connection", id: ObjectId, tool: string];

export function targetTuple(target: Link["target"]): TargetTuple {
  switch (target.kind) {
    case "unresolved":
      return [target.kind];
    case "connection":
      return [target.kind, target.id, target.tool];
    default:
      return [target.kind, target.id];
  }
}

/** An explicit choice of whatever has this name in the proposed set, for a new reference or in place of a link. */
export interface Selection {
  readonly select: string;
  readonly spelling?: never;
  readonly target?: never;
}

/** A snapshot fixes the version of each task in it, so a binding names none. */
type Unaddressed = Omit<ToolBinding, "target" | "revision">;

/** A binding of a saved task, with its link in place of a name. */
export interface LinkedBinding extends Unaddressed {
  readonly link: Link;
}

/** A binding to be saved, which retains a link as it is or selects a target. */
export interface ProposedBinding extends Unaddressed {
  readonly link: Link | Selection;
}
