import type { RecordedMessage } from "../history/conversation.js";

import type { InvocationNode, InvocationSummary, RunNode } from "./nodes.js";

/** Keep the current turn open across child dispatch so tool replies stay with their request. */
export function invocationNode(summary: InvocationSummary) {
  const children: RunNode[] = [];
  const node: InvocationNode = { kind: "invocation", ...summary, children };
  let messages: RecordedMessage[] | undefined;
  let answered = false;
  let index = 0;

  function appendMessage(message: RecordedMessage) {
    if (!messages || (answered && message.role !== "tool")) {
      messages = [];
      children.push({ kind: "turn", index: index++, messages });
      answered = false;
    }
    messages.push(message);
    if (message.role === "assistant") {
      answered = true;
    }
  }

  return { node, children, appendMessage };
}
