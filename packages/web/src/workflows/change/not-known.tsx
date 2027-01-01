import { ConsoleButton } from "../../controls/button.js";
import { commandOf } from "../../saved/command.js";

interface Props {
  readonly action: string;
  /** What may have been done, such as "daily-digest was saved". */
  readonly what: string;
}

/** That nobody could tell what came of a command, with a way to ask again and one to leave it. */
export function NotKnown({ action, what }: Props) {
  const command = commandOf(action);
  if (command.useSnapshot() !== "unknown") {
    return null;
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2.5 text-warn">
      The server did not tell what came of it, so it is not known whether {what}.
      <ConsoleButton small onClick={command.askAgain}>
        Ask again
      </ConsoleButton>
      <ConsoleButton small onClick={command.giveUp}>
        Leave it
      </ConsoleButton>
    </div>
  );
}
