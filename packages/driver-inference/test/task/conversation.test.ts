import { expect, onTestFinished, test } from "vitest";
import { fauxAssistantMessage as message, fauxText, fauxThinking, fauxToolCall as call } from "@earendil-works/pi-ai";

import { createEngine, createRunInspector, inMemoryCatalog, inMemoryRunStore } from "@quasit/core";

import type { InferenceDriverOptions } from "../../src/driver/contract.js";
import { SUBMIT } from "../../src/index.js";
import { reminder } from "../../src/turn/submission.js";
import { setup } from "../support/fixture.js";
import { answer, classifier, reader, submit, query, withLookup } from "../support/classifier.js";

async function fixture(captureConversation: boolean, limits: InferenceDriverOptions["limits"] = {}) {
  const { provider, runtime } = await setup({ limits });
  const store = inMemoryRunStore();
  const engine = createEngine({
    tasks: inMemoryCatalog([withLookup]),
    drivers: { inference: runtime },
    history: { store, captureConversation, canRead: () => true },
    tools: [{ contract: reader, execute: input => Promise.resolve({ result: input.count ?? null }) }],
    policy: () => true,
  });
  onTestFinished(() => engine.close());
  return { engine, provider, store, inspector: createRunInspector(engine.runs) };
}

test("an opted-in conversation preserves visible blocks, repeated calls and the missing-answer reminder", async () => {
  const { engine, provider, inspector, store } = await fixture(true);
  provider.setResponses([
    message([
      fauxThinking("internal block"),
      { ...fauxText("Checking policy."), textSignature: "provider signature" },
      call("lookup", { count: 1 }, { id: "first" }),
      call("lookup", { count: 2 }, { id: "second" }),
    ]),
    message("I found an order."),
    submit(),
  ]);
  const { runId, output } = await engine.invoke("classify", query);
  expect(output).toEqual(answer);
  const tree = await inspector.tree(runId);
  const root = tree?.calls[0];
  if (!root) {
    throw new Error("Missing root");
  }
  const chat = await inspector.conversation(runId, root.invocationId);
  const messages = chat?.messages;
  expect(messages?.map(m => m.role)).toEqual([
    "system",
    "user",
    "assistant",
    "tool",
    "tool",
    "assistant",
    "user",
    "assistant",
    "tool",
  ]);
  expect(messages?.[0]).toMatchObject({ text: classifier.artifact.payload.instructions + "\n" + reminder });
  expect(messages?.[1]).toMatchObject({ text: JSON.stringify(query) });
  expect(messages?.[2]).toMatchObject({
    content: [
      { type: "text", text: "Checking policy." },
      { type: "toolCall", id: "first", name: "lookup", arguments: { count: 1 } },
      { type: "toolCall", id: "second", name: "lookup", arguments: { count: 2 } },
    ],
  });
  expect(messages?.[3]).toMatchObject({ callId: "first", name: "lookup", text: '{"result":1}', isError: false });
  expect(messages?.[4]).toMatchObject({ callId: "second", name: "lookup", text: '{"result":2}', isError: false });
  expect(messages?.[5]).toMatchObject({ content: [{ type: "text", text: "I found an order." }] });
  expect(messages?.[6]).toMatchObject({ text: reminder });
  expect(messages?.[7]).toMatchObject({ content: [{ name: SUBMIT, arguments: answer }] });
  expect(messages?.[8]).toMatchObject({ name: SUBMIT, text: "Accepted", isError: false });
  expect(JSON.stringify(await store.read(runId))).not.toMatch(/internal block|provider signature/);
  expect(root.children.map(child => child.kind)).toEqual(["turn", "invocation", "invocation", "turn", "turn"]);
  const turns = root.children.filter(child => child.kind === "turn");
  expect(turns.map(turn => turn.messages.map(m => m.role))).toEqual([
    ["system", "user", "assistant", "tool", "tool"],
    ["assistant"],
    ["user", "assistant", "tool"],
  ]);
  expect(turns.flatMap(turn => turn.messages)).toEqual(messages);
  expect(JSON.stringify(await inspector.invocation(runId, root.invocationId))).not.toContain("Checking policy");
  const lookup = root.children.find(child => child.kind === "invocation");
  if (!lookup) {
    throw new Error("Missing tool");
  }
  expect(await inspector.conversation(runId, lookup.invocationId)).toBeUndefined();
  expect(provider.state.callCount).toBe(3);
});

test("capture is independent of progress and disabled unless requested", async () => {
  const { engine, provider, store } = await fixture(false);
  provider.setResponses([message("private narration"), submit()]);
  const { runId } = await engine.invoke("classify", query);
  const trace = await store.read(runId);
  expect(trace?.events.some(event => event.type === "message")).toBe(false);
  expect(JSON.stringify(trace)).not.toMatch(/private narration|Find order|Classify the ticket/);
});

// The shorter reply fits while streaming but exceeds 32 bytes once serialized.
test("omit responses exceeding the byte ceiling", async () => {
  const { provider, engine, store } = await fixture(true, { maxOutputBytes: 32 });
  provider.setResponses([message("oversize after JSON")]);
  await expect(engine.invoke("classify", query)).rejects.toMatchObject({ code: "limit" });
  for await (const { runId } of store.list()) {
    const trace = await store.read(runId);
    expect(trace?.status).toBe("failed");
    expect(JSON.stringify(trace)).not.toContain("oversize");
    return;
  }
  throw new Error("Missing run");
});
