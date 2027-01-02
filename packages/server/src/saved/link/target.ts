import type { ToolBinding } from "@quasit/core";

import type { ObjectId } from "../identity/ids.js";

/** The exact thing that a reference leads to, whatever it is called. */
export type Target =
  | { readonly kind: "task"; readonly id: ObjectId }
  | { readonly kind: "builtin"; readonly id: ObjectId }
  /** `tool` is the name that the connection's own server gives the tool. */
  | { readonly kind: "connection"; readonly id: ObjectId; readonly tool: string };

/** As it is stored and digested: a change here changes both. */
export type TargetTuple =
  readonly [kind: "task" | "builtin", id: ObjectId] | readonly [kind: "connection", id: ObjectId, tool: string];

export const targetTuple = (target: Target): TargetTuple =>
  target.kind === "connection" ? [target.kind, target.id, target.tool] : [target.kind, target.id];

/** A binding of a saved task. It names no version, since a snapshot fixes that of each task in it. */
export interface LinkedBinding extends Omit<ToolBinding, "target" | "revision"> {
  readonly target: Target;
}
