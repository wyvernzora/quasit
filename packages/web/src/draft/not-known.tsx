import { ConsoleButton } from "../controls/button.js";
import type { Command } from "../saved/command.js";

interface Props {
  readonly command: Command;
  /** What may have been carried out, such as "the change was saved". */
  readonly what: string;
}

/** That nobody knows what came of a command, with a button that asks again and one that leaves it. */
export function NotKnown({ command, what }: Props) {
  const state = command.useSnapshot();
  return (
    state === "unknown" && (
      <p role="alert" className="flex flex-wrap items-center gap-2.5 text-bad">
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
