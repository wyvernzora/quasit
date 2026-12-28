import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";

import { offerHelp, offerLabel } from "./pins.js";
import type { ReadStatus } from "./run.js";

interface Props {
  readonly runId: string;
  /** The targets the offer pins, none when every one is pinned or none was recorded. */
  readonly targets: readonly string[];
  /** Where the run's read stands, and why it failed. */
  readonly reading: boolean;
  readonly error: string | undefined;
  readonly onRetry: () => void;
  readonly onPin: (targets: readonly string[]) => void;
}

/**
 * The offer over the rows to pin the run's recorded answers at once, as the design draws it on a blue tint; while the
 * run is read, that it is, and when it could not be, why, with a button that reads it again.
 */
export function TestOffer({ runId, targets, reading, error, onRetry, onPin }: Props) {
  if (reading || error !== undefined) {
    return <Reading what="The run" error={error} onRetry={onRetry} />;
  }
  if (!targets.length) {
    return null;
  }
  return (
    <div className="mb-1.5 flex flex-col gap-1.5 rounded-md bg-selected px-2.5 py-2">
      <ConsoleButton
        look="goOutline"
        small
        className="self-start"
        onClick={() => {
          onPin(targets);
        }}
      >
        <Icon name="pinned" />
        {offerLabel(targets.length)}
      </ConsoleButton>
      <Help>{offerHelp(runId)}</Help>
    </div>
  );
}

interface SourceOffer {
  readonly runId: string;
  readonly targets: readonly string[];
  readonly status: ReadStatus | undefined;
  readonly read: { readonly error?: string; readonly reload: () => void };
  readonly pin: (targets: readonly string[]) => void;
}

/** The offer to pin the answers of the run the panel was opened from. */
export const sourceOffer = ({ runId, targets, status, read, pin }: SourceOffer) => (
  <TestOffer
    runId={runId}
    targets={targets}
    reading={status === "reading"}
    error={read.error}
    onRetry={read.reload}
    onPin={pin}
  />
);
