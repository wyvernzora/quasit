import { counted } from "../../draft/words.js";
import type { CommandState } from "../../saved/command.js";

interface Published {
  /** Unless the page does not know which it is. */
  readonly version: string | undefined;
  readonly isLive: boolean;
  readonly tasks: number;
  readonly automations: readonly string[];
}

/**
 * The toast after a publication: its version, how many tasks it changed, and the automations that run it from now on,
 * or that another was published since. A change of the settings meanwhile leaves the same version live.
 */
export function publishedText({ version, isLive, tasks, automations }: Published) {
  if (version === undefined) {
    return `Published: ${counted(tasks, "task")}.`;
  }
  const forWhom = automations.length > 0 ? " for " + automations.join(", ") : "";
  return (
    `Published version ${version}: ${counted(tasks, "task")}. ` +
    (isLive ? `It is the live version now${forWhom}.` : "Another version was published since.")
  );
}

/** What the blocking dialog says. */
export const dialogWords: Readonly<Record<Exclude<CommandState, "idle">, { title: string; body: string }>> = {
  sending: { title: "Publishing…", body: "The server looks at the review again first." },
  unknown: {
    title: "The server did not confirm the publish.",
    body: "It is not known whether the changes were published; the server may still be working on it.",
  },
};
