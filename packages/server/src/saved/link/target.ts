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

/** An explicit choice of whatever has this name in the proposed set, for a new reference or in place of a link. */
export interface Selection {
  readonly select: string;
  readonly spelling?: never;
  readonly target?: never;
}

type Unaddressed = Omit<ToolBinding, "target">;

/** A binding of a saved task, with its link in place of a name. */
export interface LinkedBinding extends Unaddressed {
  readonly link: Link;
}

/** A binding to be saved, which retains a link as it is or selects a target. */
export interface ProposedBinding extends Unaddressed {
  readonly link: Link | Selection;
}
