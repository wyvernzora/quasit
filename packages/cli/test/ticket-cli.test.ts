import { execFile } from "node:child_process";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test } from "vitest";

import type { Conversation, InvocationNode, RunNode, RunResult, RunTree } from "@quasit/core";

import { ticketWorkspace } from "./ticket-workspace.js";

const main = fileURLToPath(new URL("../dist/main.js", import.meta.url));

// Fail the inspecting process if it even tries to load an execution dependency.
const guard = `import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next) {
  if (['@quasit/driver-inference', '@quasit/catalog', '@quasit/driver-typescript', './demo/ticket-engine.js'].includes(specifier))
    throw new Error('Inspector loaded execution code');
  return next(specifier, context);
}});`;

async function cli(cwd: string, ...args: string[]) {
  const flags = args[0] === "runs" ? ["--import", "data:text/javascript," + encodeURIComponent(guard)] : [];
  const { stdout } = await promisify(execFile)(process.execPath, [...flags, main, ...args], {
    cwd,
    env: { HOME: cwd },
    timeout: 30000,
  });
  return JSON.parse(stdout) as unknown;
}

function child(calls: readonly RunNode[], name: string) {
  const node = calls.find((call): call is InvocationNode => call.kind === "invocation" && call.name === name);
  if (!node) throw new Error("Missing " + name);
  return node;
}

test("inspect a complete offline workflow from new processes without any tasks", async () => {
  const cwd = await ticketWorkspace();
  const result = (await cli(cwd, "demo", "open")) as RunResult;
  const { runId } = result;
  expect(result).toEqual({ runId, output: { status: "routed", queue: "orders" } });
  const trace = join(cwd, "history", runId, "trace.jsonl");
  const before = await readFile(trace, "utf8");
  expect(before).not.toMatch(/Where is my parcel|ORD-123/);
  await rename(join(cwd, "tasks"), join(cwd, "offline"));

  expect(await cli(cwd, "runs", "list")).toMatchObject({ runId, status: "succeeded" });
  const tree = (await cli(cwd, "runs", "show", runId)) as RunTree;
  const root = child(tree.calls, "support/route-ticket");
  const classify = child(root.children, "support/classify-message");
  const lookup = child(classify.children, "support/look-up-policy");
  expect(child(lookup.children, "fixture/read-policy").driver).toBe("host");
  expect(classify.retries.map(retry => retry.reason)).toEqual(["validation"]);
  expect(tree.usage).toEqual(classify.usage);
  expect(tree.usage?.complete).toBe(true);
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const)
    expect(tree.usage?.[key]).toBeTypeOf("number");
  const inspect = (node: InvocationNode) => cli(cwd, "runs", "inspect", runId, node.invocationId);
  expect(await inspect(root)).toMatchObject({ input: { value: { id: "open" } }, output: { value: result.output } });
  expect(await inspect(classify)).toMatchObject({
    input: { value: { message: null }, redactedPaths: [["message"]] },
    output: { value: { category: "order" } },
  });
  expect(await inspect(lookup)).toMatchObject({
    input: { value: {} },
    output: { value: { policy: "Classify parcel tracking requests as order." } },
  });
  expect(await inspect(child(root.children, "support/get-ticket"))).toMatchObject({
    output: {
      value: { id: "open", version: 1, open: true, message: null, orderRef: null },
      redactedPaths: [["message"], ["orderRef"]],
    },
  });
  expect(await inspect(child(root.children, "support/route-if-open"))).toMatchObject({
    input: { value: { id: "open", version: 1, queue: "orders" } },
    output: { value: { applied: true } },
  });
  expect(await readFile(trace, "utf8")).toBe(before);
}, 60000);

test("failure after a completed effect keeps the write receipt and a sanitized error", async () => {
  const cwd = await ticketWorkspace();
  const path = join(cwd, "tasks/support/route-ticket/task.ts");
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
  const failure = await cli(cwd, "demo", "open").catch((error: unknown) => error);
  expect(failure).toMatchObject({ code: 1, stdout: "" });
  const { runId, code } = JSON.parse((failure as { stderr: string }).stderr) as { runId: string; code: string };
  expect(code).toBe("internal");
  const tree = (await cli(cwd, "runs", "show", runId)) as RunTree;
  expect(tree).toMatchObject({ runId, status: "failed", error: code });
  const root = child(tree.calls, "support/route-ticket");
  const writer = child(root.children, "support/route-if-open");
  const effect = child(writer.children, "fixture/conditional-route");
  expect(await cli(cwd, "runs", "inspect", runId, effect.invocationId)).toMatchObject({
    status: "succeeded",
    runStatus: "failed",
    output: { value: { applied: true } },
  });
  expect(await readFile(join(cwd, "history", runId, "trace.jsonl"), "utf8")).not.toContain("private failure");
}, 60000);

test("chat can be read after exit and pairs a rejected submission with its correction", async () => {
  const cwd = await ticketWorkspace();
  const { runId } = (await cli(cwd, "demo", "open", "--chat")) as RunResult;
  await rename(join(cwd, "tasks"), join(cwd, "offline"));
  const tree = (await cli(cwd, "runs", "show", runId)) as RunTree;
  const root = child(tree.calls, "support/route-ticket");
  const classify = child(root.children, "support/classify-message");
  const chat = (await cli(cwd, "runs", "chat", runId, classify.invocationId)) as Conversation;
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
  await expect(cli(cwd, "runs", "chat", runId, root.invocationId)).rejects.toMatchObject({
    code: 1,
    stderr: "Conversation not found\n",
  });
}, 60000);
