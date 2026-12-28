import type { AgentSession } from "@earendil-works/pi-coding-agent";

import { toolMessage } from "../messages.js";

import { isActive, type Listeners } from "./listeners.js";

type AgentEvent = Parameters<Parameters<AgentSession["agent"]["subscribe"]>[0]>[0];
type AssistantEnd = Extract<AgentEvent, { type: "message_end" }>["message"];

export function onAgentEvent(listeners: Listeners, event: AgentEvent) {
  const { turn, budget } = listeners;
  // A streamed overrun stops execution, but Pi can still report the attempt's usage.
  if (turn.signal.aborted) {
    return;
  }
  if (event.type === "message_end" && event.message.role === "assistant") {
    endAssistantMessage(listeners, event.message);
  }
  if (budget.failure) {
    return;
  }
  if (event.type === "message_update" && "delta" in event.assistantMessageEvent) {
    streamDelta(listeners, event.assistantMessageEvent);
  }
  if (event.type === "message_end" && event.message.role === "toolResult") {
    countToolResult(listeners, event.message);
  }
}

function endAssistantMessage(
  { budget, loadout, usage, observer }: Listeners,
  message: AssistantEnd & { role: "assistant" },
) {
  if (message.stopReason === "error") {
    observer.inspectError(message.errorMessage);
  }
  if (!budget.failure) {
    loadout.inspect(message);
  }
  usage.report(message.usage);
}

function streamDelta(
  { turn, budget }: Listeners,
  event: Extract<AgentEvent, { type: "message_update" }>["assistantMessageEvent"] & { delta: string },
) {
  if (!budget.stream(event.delta)) {
    return;
  }
  const { update } = turn;
  if (event.type === "text_delta") {
    update({ type: "text", delta: event.delta });
  }
}

// Pi emits this for both successful tools and errors it creates before execute().
function countToolResult(listeners: Listeners, message: AssistantEnd & { role: "toolResult" }) {
  for (const block of message.content) {
    listeners.budget.count(block.type === "text" ? block.text : block.data);
  }
  if (isActive(listeners)) {
    listeners.turn.invocation?.recordMessage?.(toolMessage(message));
  }
}
