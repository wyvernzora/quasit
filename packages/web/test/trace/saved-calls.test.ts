import { expect, test } from "vitest";

import type { ConversationMessage } from "@quasit/api";
import type { RunTurn } from "@quasit/api/internal";

import { callsOf } from "../../src/trace/saved-calls.js";
import { calledAs } from "../support/told-runs.js";

const turn = (index: number, attempt: number, messages?: readonly ConversationMessage[]): RunTurn => ({
  ...{ kind: "turn", index, attempt, at: 100 },
  ...(messages && { messages: messages.map(message => ({ at: 100, message })) }),
});

const answer = (text: string, stopReason = "stop"): ConversationMessage => ({
  ...{ role: "assistant", stopReason, content: [{ type: "text", text }] },
});

test("each call stands under its caller by its path, with its content, and turns are no calls", () => {
  const tool = calledAs("0/0", { name: "mail/send", driver: "mcp", input: null, uncertainEffect: true });
  const root = calledAs("0", { finishedAt: 160, input: { a: 1 }, output: { b: 2 }, children: [turn(0, 0), tool] });
  const [shown, ...others] = callsOf({ calls: [root] });
  expect(others).toEqual([]);
  expect(shown).toMatchObject({ id: "0", task: true, durationMs: 60, input: { value: { a: 1 } } });
  expect(shown).toMatchObject({ output: { value: { b: 2 } }, children: [{ id: "0/0", task: false }] });
  // Any value can be an input, and a tool does not tell when it answered.
  expect(shown?.children[0]).toMatchObject({ status: "succeeded", input: { value: null }, uncertainEffect: true });
  expect(shown?.children[0]).not.toHaveProperty("durationMs");
  expect(shown?.children[0]).not.toHaveProperty("output");
});

test("a call without an end goes on, unless something of it is missing", () => {
  const children = [
    calledAs("0/0", { status: "unfinished" }),
    calledAs("0/1", { status: "unfinished", incomplete: true }),
  ];
  const [root] = callsOf({ calls: [calledAs("0", { status: "unfinished", children })] });
  expect([root, ...(root?.children ?? [])].map(call => call?.status)).toEqual(["running", "running", "unfinished"]);
});

test("a turn that was made again is once in the conversation: what it was told, and its last answer", () => {
  const prompt: ConversationMessage = { role: "user", text: "Look" };
  const turns = [turn(0, 0, [prompt, answer("", "error")]), turn(0, 1, [answer("Done")]), turn(1, 2, [answer("More")])];
  const retries = [{ attempt: 1, at: 100, reason: "provider" }];
  const [asked] = callsOf({ calls: [calledAs("0", { driver: "inference", retries, children: turns })] });
  expect(asked?.messages).toEqual([prompt, answer("Done"), answer("More")]);
  expect(asked).toMatchObject({ retries: ["provider"] });
  expect(asked).not.toHaveProperty("hidesConversation");
  const [hidden] = callsOf({ calls: [calledAs("0", { driver: "inference", children: [turn(0, 0)] })] });
  expect(hidden).toMatchObject({ messages: [], hidesConversation: true });
});

test("a call that a test refused tells in the words of the test panel what would answer it", () => {
  const errorText = "Refused in a test run. Name it in live or give it an answer: mail/send";
  const [refused] = callsOf({ calls: [calledAs("0", { status: "failed", error: "tool", errorText })] });
  expect(refused?.errorText).toBe("Refused in a test run. Choose Live or Mocked for it: mail/send");
});
