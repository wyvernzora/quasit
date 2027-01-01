import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";

/** Why a delete did not happen, in red, as the design's banner says it. */
export function Refused({ text }: { readonly text: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-lg border-[1.5px] border-bad bg-bad-fill px-3.5 py-2.5"
    >
      <Icon name="failed" className="mt-0.5 text-bad" />
      <span>
        <strong>Delete refused. </strong>
        {text}
      </span>
    </div>
  );
}

/** In the delete's place until the tasks are read: that they are being read, or that they could not be. */
export function TasksUnread({ failed, onRetry }: { readonly failed: boolean; readonly onRetry: () => void }) {
  if (!failed) {
    return <p className="text-muted-foreground">Reading the tasks…</p>;
  }
  return (
    <p role="alert" className="flex flex-wrap items-center gap-2.5 text-bad">
      The tasks could not be read, so it is not known whether a task uses it.
      <ConsoleButton small onClick={onRetry}>
        Try again
      </ConsoleButton>
    </p>
  );
}

interface QuestionProps {
  /** Whether the connection is another than it was when this was asked before. */
  readonly isChanged: boolean | undefined;
  readonly busy: boolean;
  readonly onConfirm: () => void;
  readonly onKeep: () => void;
}

/** The question Delete asks: whether to delete, refused while writes are in flight, or keep the connection. */
export function DeleteQuestion({ isChanged, busy, onConfirm, onKeep }: QuestionProps) {
  return (
    <div
      role="alertdialog"
      aria-labelledby="connection-delete"
      className="flex flex-wrap items-center gap-2.5 rounded-lg border-[1.5px] border-bad bg-card px-3.5 py-2.5"
    >
      <strong id="connection-delete">
        {isChanged && "It changed on the server and was not deleted. "}
        Delete this connection? No published task uses it. It is removed at once.
      </strong>
      <ConsoleButton look="risk" autoFocus disabled={busy} onClick={onConfirm}>
        Delete connection
      </ConsoleButton>
      <ConsoleButton onClick={onKeep}>Keep it</ConsoleButton>
    </div>
  );
}
