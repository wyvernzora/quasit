import { ConsoleButton } from "../controls/button.js";
import type { Command } from "../saved/command.js";

/** A command of which nobody could tell whether it was carried out, and what to do about it. */
export function NotKnown({ what, command }: { readonly what: string; readonly command: Command }) {
  return (
    command.useSnapshot() === "unknown" && (
      <p role="alert" className="flex flex-wrap items-center gap-2.5 text-warn">
        It is not known whether {what}.
        <ConsoleButton small onClick={command.askAgain}>
          Ask again
        </ConsoleButton>
        <ConsoleButton small onClick={command.giveUp}>
          Leave it
        </ConsoleButton>
      </p>
    )
  );
}
