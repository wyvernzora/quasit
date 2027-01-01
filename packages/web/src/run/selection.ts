import type { RunSelection } from "@quasit/api/internal";

type Unproven = Extract<RunSelection, { readonly state: "unproven" }>;

const reasons: Readonly<Record<Unproven["reason"], string>> = {
  not_admitted: "Nothing was kept of what this run was started with",
  deleted: "This run is being deleted",
  unavailable: "What this run was started with could not be read in time",
  damaged: "What was kept of what this run was started with is damaged",
};

/** Why it is not told with which tasks a run is carried out, without a full stop. */
export const unprovenText = ({ reason }: Unproven) => reasons[reason];

/** Whether it is worth asking again which tasks those are. */
export const isUnread = (selection: RunSelection) =>
  selection.state === "unproven" && selection.reason === "unavailable";
