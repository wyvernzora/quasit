import { ConsoleButton } from "./button.js";

interface Props {
  /** What could not be read, as the start of a sentence, such as "The run counts". */
  readonly what: string;
  readonly error: string;
  readonly onRetry: () => void;
}

/** A read that failed, in place of what it would have shown: why, and a button that reads it again. */
export function ReadFailure({ what, error, onRetry }: Props) {
  return (
    <p role="alert" className="flex flex-wrap items-center gap-2.5 text-bad">
      {what} could not be read: {error}
      <ConsoleButton small onClick={onRetry}>
        Try again
      </ConsoleButton>
    </p>
  );
}

/**
 * The settings document could not be read, over the automations read before if there are any. They are read with the
 * page, so reading them again is loading the page again.
 */
export function SettingsFailure({ error }: { readonly error: string }) {
  return (
    <ReadFailure
      what="The settings"
      error={error}
      onRetry={() => {
        location.reload();
      }}
    />
  );
}

/** What waits for a read: that it is being read, or why it could not be, with a button that reads it again. */
export function Reading({ what, error, onRetry }: Omit<Props, "error"> & { readonly error: string | undefined }) {
  if (error !== undefined) {
    return <ReadFailure what={what} error={error} onRetry={onRetry} />;
  }
  return <p className="text-muted-foreground">Reading {what.replace(/^The /, "the ")}…</p>;
}
