import { counted } from "../../draft/words.js";
import type { CommandState } from "../../saved/command.js";
import type { Target } from "../opened/store.js";

interface Published {
  /** What the version is called that was gone back to, if it was not the draft that was published. */
  readonly earlier?: string | undefined;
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
export function publishedText({ earlier, version, isLive, tasks, automations }: Published) {
  const done = earlier === undefined ? "Published" : `Went back to ${earlier}`;
  if (version === undefined) {
    return `${done}: ${counted(tasks, "task")}.`;
  }
  const forWhom = automations.length > 0 ? " for " + automations.join(", ") : "";
  return (
    `${done}${earlier === undefined ? "" : " as"} version ${version}: ${counted(tasks, "task")}. ` +
    (isLive ? `It is the live version now${forWhom}.` : "Another version was published since.")
  );
}

type DialogWords = Readonly<Record<Exclude<CommandState, "idle">, { title: string; body: string }>>;

const sendingBody = "The server looks at the review again first.";

const publishing: DialogWords = {
  sending: { title: "Publishing…", body: sendingBody },
  unknown: {
    title: "The server did not confirm the publish.",
    body: "It is not known whether the changes were published; the server may still be working on it.",
  },
};

const goingBack: DialogWords = {
  sending: { title: "Going back…", body: sendingBody },
  unknown: {
    title: "The server did not confirm that it went back.",
    body: "It is not known whether the earlier version is live again; the server may still be working on it.",
  },
};

/** What the blocking dialog says. */
export const dialogWords = (targetId: Target) => (targetId === null ? publishing : goingBack);
