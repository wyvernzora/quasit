import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { ReadFailure, Reading, SettingsFailure } from "../controls/read-failure.js";
import type { WorkflowsState } from "../settings/workflows-state.js";
import type { useSay } from "../controls/toast.js";

import type { Attention } from "./store.js";
import { seenToast } from "./attention.js";
import { attention } from "./use-attention.js";

/** The failed runs' read while it has not answered, or once it failed; nothing once it answered. */
export function failedRunsRead(failed: Attention) {
  return failed.runs === undefined ? (
    <Reading what="The failed runs" error={failed.error} onRetry={attention.read} />
  ) : (
    failed.error !== undefined && <ReadFailure what="The failed runs" error={failed.error} onRetry={attention.read} />
  );
}

/** The settings' read while it has not answered, or once it failed; nothing once it answered. */
export function settingsRead({ answer, error }: WorkflowsState) {
  return answer === undefined && error === undefined ? (
    <p className="text-muted-foreground">Reading the settings…</p>
  ) : (
    error !== undefined && <SettingsFailure error={error} />
  );
}

/** Mark failed runs as seen, with a toast that says how many. */
export function markButton(say: ReturnType<typeof useSay>) {
  return (
    <ConsoleButton
      look="now"
      onClick={() => {
        say(seenToast(attention.markSeen()));
      }}
    >
      <Icon name="now" />
      Mark failed runs as seen
    </ConsoleButton>
  );
}
