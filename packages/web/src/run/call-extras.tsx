import { Part } from "../code/blocks.js";
import type { IconName } from "../controls/icons.js";
import type { TestMode } from "../task/test-panel/modes.js";
import type { Call } from "../trace/call-tree.js";

import { ConversationView } from "./conversation-view.js";
import { noConversation } from "./conversation-note.js";

/** How a test run answered a call, in words, by its icon and in its colour. */
export const modes: Readonly<Record<TestMode, { word: string; icon: IconName; tone: string }>> = {
  live: { word: "Live", icon: "live", tone: "text-ok" },
  pinned: { word: "Pinned", icon: "pinned", tone: "text-run" },
  mocked: { word: "Mocked", icon: "mocked", tone: "text-warn" },
  refused: { word: "Refused", icon: "refused", tone: "text-muted-foreground" },
};

/**
 * What is told of a call beyond what the design shows, each in the panel's own parts: an inference call's conversation,
 * and that something of the call is missing.
 */
export function CallExtras({ call }: { readonly call: Call }) {
  const note = noConversation(call);
  return (
    <>
      {call.driver === "inference" && (
        <Part title="Conversation">
          {note ? (
            <span className="text-muted-foreground">{note}</span>
          ) : (
            <ConversationView messages={call.messages} isAnswered={call.status === "succeeded"} />
          )}
        </Part>
      )}
      {call.incomplete && (
        <Part title="Incomplete">
          <span className="text-bad">Something of this call is missing, or does not agree with the rest.</span>
        </Part>
      )}
    </>
  );
}
