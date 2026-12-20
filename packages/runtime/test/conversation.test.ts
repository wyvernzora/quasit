import { expect, onTestFinished, test } from "vitest";
import { fauxAssistantMessage as message, fauxText, fauxThinking, fauxToolCall as call } from "@earendil-works/pi-ai";

import { createEngine, createRunInspector, inMemoryCatalog, inMemoryRunStore } from "@quasit/core";

import { SUBMIT } from "../src/index.js";
import { reminder } from "../src/submission.js";

import { setup } from "./fixture.js";
import { answer, classifier, reader, submit, task, withLookup } from "./inference-fixture.js";

async function fixture(captureConversation: boolean) {
  const { provider, runtime } = await setup();
  const store = inMemoryRunStore();
  const engine = createEngine({
    cells: inMemoryCatalog([withLookup]),
    runtimes: { inference: runtime },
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
  const { runId, output } = await engine.invoke("classify", task);
  expect(output).toEqual(answer);
  const tree = await inspector.tree(runId);
  const root = tree?.calls[0];
  if (!root) throw new Error("Missing root");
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
  expect(messages?.[1]).toMatchObject({ text: JSON.stringify(task) });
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
  expect(JSON.stringify(tree)).not.toContain("Checking policy");
  expect(JSON.stringify(await inspector.invocation(runId, root.invocationId))).not.toContain("Checking policy");
  expect(await inspector.conversation(runId, root.children[0]?.invocationId ?? "")).toBeUndefined();
  expect(provider.state.callCount).toBe(3);
});

test("capture is independent of progress and disabled unless requested", async () => {
  const { engine, provider, store } = await fixture(false);
  provider.setResponses([message("private narration"), submit()]);
  const { runId } = await engine.invoke("classify", task);
  const trace = await store.read(runId);
  expect(trace?.events.some(event => event.type === "message")).toBe(false);
  expect(JSON.stringify(trace)).not.toMatch(/private narration|Find order|Classify the ticket/);
});

test("an unsuccessful turn retains its actual response without treating it as a successful submission", async () => {
  const { engine, provider, inspector } = await fixture(true);
  provider.setResponses([message("first"), message("second"), message("last")]);
  await expect(engine.invoke("classify", task)).rejects.toMatchObject({ code: "structured" });
  const runs = [];
  for await (const entry of inspector.list()) runs.push(entry);
  const [run] = runs;
  if (!run) throw new Error("No history");
  const tree = await inspector.tree(run.runId);
  const chat = await inspector.conversation(run.runId, tree?.calls[0]?.invocationId ?? "");
  expect(chat?.messages.at(-1)).toMatchObject({ role: "assistant", content: [{ type: "text", text: "last" }] });
  expect(tree?.status).toBe("failed");
});
