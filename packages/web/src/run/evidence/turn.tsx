import type { AssistantPart, ConversationMessage } from "@quasit/api";

import { Part } from "../../code/blocks.js";
import { jsonText } from "../../format/json-text.js";

import { redactedChip } from "./disclosed.js";
import type { TurnNode } from "./nodes.js";

/** One turn of a model with its own messages. A reply can be in a later turn, so none is said to be missing here. */
export function TurnView({ turn: { index, attempt, messages } }: { readonly turn: TurnNode }) {
  return (
    <Part title={`Turn ${String(index + 1)}, request ${String(attempt + 1)}`}>
      {messages.redacted ? <span>{redactedChip}</span> : messages.value.map(messageView)}
    </Part>
  );
}

const messageView = (message: ConversationMessage, index: number) => (
  <div key={index} className="flex flex-col gap-1">
    {message.role === "assistant" ? (
      <>
        <strong>assistant, {message.stopReason}</strong>
        {message.content.map(partView)}
      </>
    ) : (
      <>
        <strong>
          {message.role === "tool"
            ? `${message.isError ? "error" : "reply"} of ${message.name} to ${message.callId}`
            : message.role}
        </strong>
        <pre>{message.text}</pre>
      </>
    )}
  </div>
);

const partView = (part: AssistantPart, index: number) =>
  part.type === "text" ? (
    <pre key={index}>{part.text}</pre>
  ) : (
    <div key={index}>
      {`asked for ${part.name} as ${part.id}${part.malformed ? ", malformed" : ""}`}
      <pre>{jsonText(part.arguments)}</pre>
    </div>
  );
