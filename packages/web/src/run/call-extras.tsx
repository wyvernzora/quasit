import type { CallStartedMode } from "@quasit/api";

import { Part } from "../code/blocks.js";
import { cn } from "../components/ui/utils.js";
import { Icon } from "../controls/icon.js";
import type { IconName } from "../controls/icons.js";
import { formatDuration } from "../format/durations.js";
import type { Call } from "../trace/call-tree.js";

import { ConversationView } from "./conversation-view.js";
import { noConversation } from "./conversation-note.js";

/** How a test run answered a call, in words, by its icon and in its colour. */
export const modes: Readonly<Record<CallStartedMode, { word: string; icon: IconName; tone: string }>> = {
  live: { word: "Live", icon: "live", tone: "text-ok" },
  pinned: { word: "Pinned", icon: "pinned", tone: "text-run" },
  mocked: { word: "Mocked", icon: "mocked", tone: "text-warn" },
  refused: { word: "Refused", icon: "refused", tone: "text-muted-foreground" },
};

interface Props {
  readonly call: Call;
  /** The run is a test run, which records every conversation. */
  readonly test: boolean;
  /** The run store reports that the end of the trace may be missing. */
  readonly incompleteTail: boolean;
}

/**
 * What the trace records of a call beyond what the design shows, each in the panel's own parts: the time it waited
 * for a slot, how a test run answered it and whether its tool was bound without its connection, an inference call's
 * conversation, and that the end of the trace may be missing.
 */
export function CallExtras({ call, test, incompleteTail }: Props) {
  const mode = call.mode && modes[call.mode];
  const note = noConversation(call, test);
  return (
    <>
      {call.queuedAt !== undefined && (
        <Part title="Waiting">
          <span>It waited {formatDuration(call.startedAt - call.queuedAt)} for a slot before it started.</span>
        </Part>
      )}
      {(mode !== undefined || call.unlisted === true) && (
        <Part title="In this test run">
          {mode && (
            <span className={cn("inline-flex items-center gap-1.5 font-semibold", mode.tone)}>
              <Icon name={mode.icon} />
              {mode.word}
            </span>
          )}
          {call.unlisted && <span>Its tool was bound without its connection, which could not list its tools.</span>}
        </Part>
      )}
      {call.driver === "inference" && (
        <Part title="Conversation">
          {note ? <span className="text-muted-foreground">{note}</span> : <ConversationView messages={call.messages} />}
        </Part>
      )}
      {incompleteTail && (
        <Part title="End of the trace">
          <span className="text-bad">
            The end of this trace may be missing: the run store reports a partial write, so calls, messages and usage
            recorded last may not be shown.
          </span>
        </Part>
      )}
    </>
  );
}
