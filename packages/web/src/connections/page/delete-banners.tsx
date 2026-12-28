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
