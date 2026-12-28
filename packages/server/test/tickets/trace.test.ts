import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, onTestFinished, test } from "vitest";

import {
  createRunInspector,
  inMemoryRunStore,
  type InvocationNode,
  type RunError,
  type RunInspector,
  type RunNode,
} from "@quasit/core";

import { ticketEngine } from "../support/ticket-engine.js";
import { ticketFixture } from "../support/ticket-fixture.js";
import { ticketWorkspace } from "../support/ticket-workspace.js";

const root = "support/route-ticket";

async function setup(captureConversation = false) {
  const workspace = await ticketWorkspace();
  const store = inMemoryRunStore();
  const engine = await ticketEngine(workspace, store, ticketFixture("open").tools, { captureConversation });
  onTestFinished(() => engine.close({ cancel: true }));
  return { workspace, store, engine, inspector: createRunInspector(engine.runs) };
}

async function treeOf(inspector: RunInspector, runId: string) {
  const tree = await inspector.tree(runId);
  if (!tree) {
    throw new Error("Missing run " + runId);
  }
  return tree;
}

function child(calls: readonly RunNode[], name: string) {
  const node = calls.find((call): call is InvocationNode => call.kind === "invocation" && call.name === name);
  if (!node) {
    throw new Error("Missing " + name);
  }
  return node;
}

test("the open ticket routes to orders, and its trace shows the call tree, the retry and only the kept fields", async () => {
  const { store, engine, inspector } = await setup();
  const result = await engine.invoke(root, { id: "open" });
  const { runId } = result;
  expect(result).toEqual({ runId, output: { status: "routed", queue: "orders" } });
  const before = await store.read(runId);
  expect(JSON.stringify(before)).not.toMatch(/Where is my parcel|ORD-123/);

  const listed = [];
  for await (const summary of inspector.list()) {
    listed.push(summary);
  }
  expect(listed).toMatchObject([{ runId, status: "succeeded" }]);
  const tree = await treeOf(inspector, runId);
  const top = child(tree.calls, root);
  const classify = child(top.children, "support/classify-message");
  const lookup = child(classify.children, "support/look-up-policy");
  expect(child(lookup.children, "fixture/read-policy").driver).toBe("host");
  expect(classify.retries.map(retry => retry.reason)).toEqual(["validation"]);
  expect(tree.usage).toEqual(classify.usage);
  expect(tree.usage?.complete).toBe(true);
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const) {
    expect(tree.usage?.[key]).toBeTypeOf("number");
  }
  const inspect = (node: InvocationNode) => inspector.invocation(runId, node.invocationId);
  expect(await inspect(top)).toMatchObject({ input: { value: { id: "open" } }, output: { value: result.output } });
  expect(await inspect(classify)).toMatchObject({
    input: { value: { message: null }, redactedPaths: [["message"]] },
    output: { value: { category: "order" } },
  });
  expect(await inspect(lookup)).toMatchObject({
    input: { value: {} },
    output: { value: { policy: "Classify parcel tracking requests as order." } },
  });
  expect(await inspect(child(top.children, "support/get-ticket"))).toMatchObject({
    output: {
      value: { id: "open", version: 1, open: true, message: null, orderRef: null },
      redactedPaths: [["message"], ["orderRef"]],
    },
  });
  expect(await inspect(child(top.children, "support/route-if-open"))).toMatchObject({
    input: { value: { id: "open", version: 1, queue: "orders" } },
    output: { value: { applied: true } },
  });
  // Inspection changes nothing in history.
  expect(await store.read(runId)).toEqual(before);
}, 60000);

test("failure after a completed effect keeps the write receipt and a sanitized error", async () => {
  const { workspace, store, engine, inspector } = await setup();
  const path = join(workspace, "tasks/support/route-ticket/task.ts");
  const source = await readFile(path, "utf8");
  await writeFile(
    path,
    source.replace("export default", "") +
      `
export default async function fail(input: Input, context: Context) {
  await routeTicket(input, context);
  throw new Error("private failure");
}`,
  );
  const failure = (await engine.invoke(root, { id: "open" }).catch((error: unknown) => error)) as RunError;
  expect(failure.code).toBe("internal");
  const { runId } = failure;
  const tree = await treeOf(inspector, runId);
  expect(tree).toMatchObject({ runId, status: "failed", error: "internal" });
  const top = child(tree.calls, root);
  const writer = child(top.children, "support/route-if-open");
  const effect = child(writer.children, "fixture/conditional-route");
  expect(await inspector.invocation(runId, effect.invocationId)).toMatchObject({
    status: "succeeded",
    runStatus: "failed",
    output: { value: { applied: true } },
  });
  expect(JSON.stringify(await store.read(runId))).not.toContain("private failure");
}, 60000);

test("a captured conversation pairs a rejected submission with its correction", async () => {
  const { engine, inspector } = await setup(true);
  const { runId } = await engine.invoke(root, { id: "open" });
  const tree = await treeOf(inspector, runId);
  const top = child(tree.calls, root);
  const classify = child(top.children, "support/classify-message");
  const chat = await inspector.conversation(runId, classify.invocationId);
  if (!chat) {
    throw new Error("Missing conversation");
  }
  expect(chat.messages.map(m => m.role)).toEqual([
    "system",
    "user",
    "assistant",
    "tool",
    "assistant",
    "tool",
    "assistant",
    "tool",
  ]);
  expect(chat.messages[4]).toMatchObject({
    content: [{ name: "submit_response", arguments: { category: "invalid" } }],
  });
  expect(chat.messages[5]).toMatchObject({ name: "submit_response", isError: true });
  expect(chat.messages[6]).toMatchObject({ content: [{ name: "submit_response", arguments: { category: "order" } }] });
  const total = chat.messages.reduce((sum, m) => (m.role === "assistant" ? sum + (m.usage?.totalTokens ?? 0) : sum), 0);
  expect(tree.usage?.totalTokens).toBe(total);
  expect(classify.children.map(node => node.kind)).toEqual(["turn", "invocation", "turn", "turn"]);
  expect(child(classify.children, "support/look-up-policy").position).toBe(0);
  expect(classify.children.flatMap(node => (node.kind === "turn" ? node.messages : []))).toEqual(chat.messages);
  expect(await inspector.conversation(runId, top.invocationId)).toBeUndefined();
}, 60000);
