import { expect, test } from "vitest";

import type { ConversationMessage } from "@quasit/api";

import { conversation } from "../../src/run/conversation.js";

const submitted = (id: string, category: string): ConversationMessage => ({
  role: "assistant",
  content: [{ type: "toolCall", id, name: "submit_response", arguments: { category } }],
  stopReason: "toolUse",
});

/** A model that looks something up, and whose first answer is rejected and then corrected. */
const corrected: readonly ConversationMessage[] = [
  { role: "system", text: "Classify the message. Call submit_response alone." },
  { role: "user", text: '{"message":"Where is my parcel?"}' },
  {
    role: "assistant",
    content: [
      { type: "text", text: "Let me read the policy." },
      { type: "toolCall", id: "t1", name: "look_up_policy", arguments: {} },
    ],
    stopReason: "toolUse",
  },
  { role: "tool", callId: "t1", name: "look_up_policy", text: '{"policy":"order"}', isError: false },
  submitted("t2", "invalid"),
  { role: "tool", callId: "t2", name: "submit_response", text: "/category is not allowed", isError: true },
  submitted("t3", "order"),
  { role: "tool", callId: "t3", name: "submit_response", text: "Accepted", isError: false },
];

test("the turns keep their order and roles, and each tool call is paired with its reply", () => {
  const entries = conversation(corrected);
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
  const [, , , rejected, accepted] = conversation(corrected);
  expect(rejected).toMatchObject({
    parts: [{ verdict: "rejected", correction: false, arguments: { category: "invalid" } }],
  });
  expect(rejected?.kind === "reply" && rejected.parts[0]?.kind === "call" && rejected.parts[0].reply?.text).toBe(
    "/category is not allowed",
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
  // Nothing answers the submission that ended the call.
  expect(conversation(messages, true)[4]).toMatchObject({ parts: [{ verdict: "accepted", reply: undefined }] });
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
