import type { ChangedRow } from "./changed-tasks.js";

/** What the panel that makes a review live says, whether it publishes the draft or goes back. */
export interface ActionWords {
  /** The panel's title and its button. */
  readonly action: string;
  readonly question: string;
  readonly confirm: string;
  /** What the message starts with. */
  readonly message: string;
  /** Which automations do something else from then on. */
  readonly reach: (automations: readonly string[]) => string;
}

const updated = ([first, ...others]: readonly ChangedRow[]) =>
  first && others.length === 0 ? first.name : String(others.length + 1) + " tasks";

const reach = (doing: string, done: string) => (automations: readonly string[]) =>
  automations.length > 0
    ? `${doing} makes this the live version for ${automations.join(", ")}, at once.`
    : `No automation does anything else once this is ${done}.`;

export const publishWords = (rows: readonly ChangedRow[]): ActionWords => ({
  ...{ action: "Publish", question: "Publish these changes as one version?", confirm: "Publish now" },
  message: "Update " + updated(rows),
  reach: reach("Publishing", "published"),
});

/** The same for going back, with what the earlier version is called. */
export const goBackWords = (earlier: string): ActionWords => ({
  ...{ action: "Go back", question: `Go back to ${earlier}?`, confirm: "Go back now" },
  message: "Go back to " + earlier,
  reach: reach("Going back", "live again"),
});
