import { expect, test } from "vitest";

import type { ConversationMessage } from "@quasit/api";

import { conversation } from "../../src/run/conversation.js";
import { noConversation } from "../../src/run/conversation-note.js";
import { findCall } from "../../src/trace/failure.js";
import { type Call, callTree } from "../../src/trace/call-tree.js";
import { corrected, inProgress } from "../support/traces.js";

const classify = (events: Parameters<typeof callTree>[0], status: string): Call => {
  const found = findCall(callTree(events, status), "classify");
  if (!found) {
    throw new Error("Missing the classifier");
  }
  return found;
};

test("the turns keep their order and roles, and each tool call is paired with its reply", () => {
  const entries = conversation(classify(corrected, "succeeded").messages);
  expect(entries.map(entry => (entry.kind === "prompt" ? entry.role : entry.kind))).toEqual([
    "system",
    "user",
    "reply",
    "reply",
    "reply",
  ]);
  const [, , first] = entries;
  expect(first).toMatchObject({
    kind: "reply",
    parts: [
      { kind: "text", text: "Let me read the policy." },
      { kind: "call", name: "look_up_policy", verdict: undefined, reply: { isError: false } },
    ],
  });
});

test("a rejected submission carries its feedback, and the correction after it is the accepted answer", () => {
  const [, , , rejected, accepted] = conversation(classify(corrected, "succeeded").messages);
  expect(rejected).toMatchObject({
    parts: [{ verdict: "rejected", correction: false, arguments: { category: "invalid" } }],
  });
  expect(rejected?.kind === "reply" && rejected.parts[0]?.kind === "call" && rejected.parts[0].reply?.text).toMatch(
    /^\/category must be equal to one of the allowed values/,
  );
  expect(accepted).toMatchObject({
    parts: [{ verdict: "accepted", correction: true, arguments: { category: "order" }, reply: { text: "Accepted" } }],
  });
});

test("a prompt sent again makes the next submission a correction, and a reply that matches no call stays apart", () => {
  const messages: ConversationMessage[] = [
    { role: "system", text: "s" },
    { role: "user", text: "u" },
    { role: "assistant", content: [{ type: "text", text: "plain" }], stopReason: "stop" },
    { role: "user", text: "Call submit_response alone" },
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "a", name: "submit_response", arguments: {} }],
      stopReason: "toolUse",
    },
    { role: "tool", callId: "b", name: "x", text: "stray", isError: false },
  ];
  const entries = conversation(messages);
  expect(entries[3]).toMatchObject({ kind: "prompt", again: true });
  expect(entries[1]).toMatchObject({ kind: "prompt", again: false });
  expect(entries[4]).toMatchObject({ parts: [{ verdict: "unanswered", correction: true, reply: undefined }] });
  expect(entries[5]).toMatchObject({ kind: "other", message: { callId: "b" } });
});

test("an inference call without a conversation says why, as far as the trace tells", () => {
  const ran = classify(inProgress, "interrupted");
  const none = { ...ran, messages: [] };
  expect(noConversation(classify(corrected, "succeeded"), false)).toBeUndefined();
  expect(noConversation({ ...none, driver: "typescript" }, false)).toBeUndefined();
  expect(noConversation({ ...none, mode: "mocked" }, true)).toMatch(/test plan answered/);
  expect(noConversation({ ...none, status: "running" }, true)).toMatch(/not sent its first prompt/);
  // Outside a test run the trace cannot tell a call that has not prompted yet from one whose conversation is not kept.
  expect(noConversation({ ...none, status: "running" }, false)).toBe(
    "None recorded so far: outside a test run a conversation is kept only when the settings set server.captureConversation.",
  );
  expect(noConversation(none, true)).toMatch(/ended before its first prompt/);
  expect(noConversation(none, false)).toBe(
    "Not recorded: outside a test run a conversation is kept only when the settings set server.captureConversation, " +
      "and the trace does not say whether it was set.",
  );
});

test("a reply pairs with the nearest earlier call of its ID that has none, so a reused ID keeps both replies", () => {
  const call = (name: string, category: string): ConversationMessage => ({
    role: "assistant",
    content: [{ type: "toolCall", id: "x", name, arguments: { category } }],
    stopReason: "toolUse",
  });
  const reply = (name: string, text: string, isError: boolean): ConversationMessage => ({
    role: "tool",
    callId: "x",
    name,
    text,
    isError,
  });
  const submitted = conversation([
    call("submit_response", "invalid"),
    reply("submit_response", "/category is invalid", true),
    call("submit_response", "order"),
    reply("submit_response", "Accepted", false),
  ]);
  expect(submitted).toMatchObject([
    { parts: [{ verdict: "rejected", correction: false, reply: { text: "/category is invalid", isError: true } }] },
    { parts: [{ verdict: "accepted", correction: true, reply: { text: "Accepted", isError: false } }] },
  ]);
  const plain = conversation([
    call("look_up", "a"),
    reply("look_up", "first", false),
    call("look_up", "b"),
    reply("look_up", "second", false),
  ]);
  expect(
    plain.map(entry => entry.kind === "reply" && entry.parts[0]?.kind === "call" && entry.parts[0].reply?.text),
  ).toEqual(["first", "second"]);
});
