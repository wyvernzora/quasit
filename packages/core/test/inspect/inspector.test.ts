import { expect, it, vi } from "vitest";

import {
  createRunInspector,
  inMemoryRunStore,
  runReader,
  type RunEvent,
  type RunReader,
  type RunTrace,
} from "@quasit/core";

const header = { runId: "run", task: "route", startedAt: 10 };
const root = {
  type: "started",
  at: 11,
  invocationId: "root",
  position: 0,
  name: "route",
  driver: "typescript",
  revision: "v1",
} as const;
const child = {
  ...root,
  parentId: "root",
  name: "classify",
  driver: "inference",
  revision: "v2",
  input: { value: { id: 7 } },
};
const usage = {
  complete: true,
  input: 2,
  output: 4,
  cacheRead: 1,
  cacheWrite: 3,
  cacheWrite1h: 2,
  reasoning: 1,
  imageOutput: 0,
  totalTokens: 10,
} as const;

function inspect(events: RunEvent[], status: RunTrace["status"], incompleteTail?: boolean) {
  const reader: RunReader = {
    list: () => {
      throw new Error("Lookup must not list history");
    },
    read: () => Promise.resolve({ ...header, events, status, ...(incompleteTail !== undefined && { incompleteTail }) }),
  };
  return createRunInspector(reader);
}

it("matches concurrent identical calls by ID through retries, nested work and reverse completion", async () => {
  const inspector = inspect(
    [
      root,
      { ...child, invocationId: "a" },
      { ...child, invocationId: "b", position: 1 },
      { type: "retry", at: 11, invocationId: "b", reason: "validation" },
      { type: "retry", at: 11, invocationId: "a", reason: "provider" },
      { type: "started", at: 12, invocationId: "tool", parentId: "a", position: 0, name: "read", driver: "host" },
      { type: "retry", at: 13, invocationId: "b", reason: "batch" },
      { type: "finished", at: 14, invocationId: "b", status: "succeeded", output: { value: "second" }, usage },
      { type: "finished", at: 16, invocationId: "tool", status: "failed", error: "tool" },
      { type: "finished", at: 17, invocationId: "a", status: "succeeded", output: { value: "first" }, usage },
      { type: "finished", at: 17, invocationId: "root", status: "succeeded", output: { redacted: true } },
      { type: "ended", at: 20, status: "succeeded" },
    ],
    "succeeded",
  );
  const tree = await inspector.tree("run");
  expect(tree).toMatchObject({
    ...header,
    status: "succeeded",
    finishedAt: 20,
    durationMs: 10,
    calls: [
      {
        invocationId: "root",
        revision: "v1",
        children: [
          {
            invocationId: "a",
            position: 0,
            usage,
            children: [{ invocationId: "tool", status: "failed", error: "tool" }],
          },
          { invocationId: "b", position: 1, usage, children: [] },
        ],
      },
    ],
  });
  expect(tree?.usage).toEqual({
    complete: true,
    input: 4,
    output: 8,
    cacheRead: 2,
    cacheWrite: 6,
    cacheWrite1h: 4,
    reasoning: 2,
    imageOutput: 0,
    totalTokens: 20,
  });
  expect(tree?.calls[0]).not.toHaveProperty("usage");
  expect(tree?.calls[0]?.children[0]).not.toHaveProperty("input");
  expect(tree?.calls[0]?.children[0]).not.toHaveProperty("output");
  expect(await inspector.invocation("run", "a")).toEqual({
    runId: "run",
    runStatus: "succeeded",
    invocationId: "a",
    parentId: "root",
    position: 0,
    name: "classify",
    revision: "v2",
    driver: "inference",
    input: child.input,
    startedAt: 11,
    finishedAt: 17,
    durationMs: 6,
    retries: [{ at: 11, reason: "provider" }],
    status: "succeeded",
    output: { value: "first" },
    usage,
  });
  expect(await inspector.invocation("run", "b")).toMatchObject({
    input: child.input,
    output: { value: "second" },
    retries: [
      { at: 11, reason: "validation" },
      { at: 13, reason: "batch" },
    ],
  });
  expect(await inspector.invocation("run", "tool")).toMatchObject({ parentId: "a", status: "failed", error: "tool" });
  expect(await inspector.invocation("run", "missing")).toBeUndefined();
});

it.each(["interrupted", "running"] as const)("preserves an %s prefix without inventing a finish", async status => {
  const incompleteTail = status === "interrupted";
  const inspector = inspect(
    [
      { ...root, input: { redacted: true } },
      { ...child, invocationId: "a" },
      { type: "finished", at: 15, invocationId: "a", status: "succeeded", output: { value: null }, usage },
      { type: "retry", at: 17, invocationId: "root", reason: "provider" },
    ],
    status,
    incompleteTail,
  );
  const tree = await inspector.tree("run");
  expect(tree).toMatchObject({ status, incompleteTail, usage: { ...usage, complete: false } });
  expect(tree).not.toHaveProperty("finishedAt");
  expect(tree).not.toHaveProperty("durationMs");
  const details = await inspector.invocation("run", "root");
  expect(details).toMatchObject({
    runStatus: status,
    incompleteTail,
    status: "unfinished",
    input: { redacted: true },
    retries: [{ at: 17, reason: "provider" }],
  });
  for (const key of ["finishedAt", "durationMs", "output", "error", "usage"]) {
    expect(details).not.toHaveProperty(key);
  }
  expect(await inspector.invocation("run", "a")).toMatchObject({ output: { value: null }, usage });
});

it("retains partial failed usage, absence and redacted paths alongside ordinary nulls", async () => {
  const input = { value: { secret: null, visible: null }, redactedPaths: [["secret"]] };
  const inspector = inspect(
    [
      { ...root, input },
      { ...child, invocationId: "a" },
      {
        type: "finished",
        at: 13,
        invocationId: "a",
        status: "failed",
        error: "provider",
        usage: { complete: false, output: 3 },
      },
      { type: "finished", at: 14, invocationId: "root", status: "cancelled", error: "cancelled", usage },
      { type: "ended", at: 15, status: "cancelled", error: "cancelled" },
    ],
    "cancelled",
  );
  const details = await inspector.invocation("run", "root");
  expect(details?.input).toEqual(input);
  expect(details).not.toHaveProperty("output");
  expect(await inspector.tree("run")).toMatchObject({
    status: "cancelled",
    error: "cancelled",
    usage: { ...usage, output: usage.output + 3, complete: false },
  });
  expect((await inspector.invocation("run", "a"))?.usage).toEqual({ complete: false, output: 3 });
});

it("supports header-only traces and failures before dispatch", async () => {
  expect(await inspect([], "interrupted").tree("run")).toEqual({ ...header, status: "interrupted", calls: [] });
  const inspector = inspect([{ type: "ended", at: 10, status: "failed", error: "unavailable" }], "failed");
  expect(await inspector.tree("run")).toEqual({
    ...header,
    status: "failed",
    error: "unavailable",
    finishedAt: 10,
    durationMs: 0,
    calls: [],
  });
  expect(await inspector.invocation("run", "root")).toBeUndefined();
});

it("carries the run's commit into the tree, and gives a run without one no commit key", async () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const store = inMemoryRunStore();
  await store.create({ ...header, commit });
  await store.create({ ...header, runId: "plain" });
  const inspector = createRunInspector(store);
  expect(await inspector.tree("run")).toStrictEqual({ ...header, commit, status: "running", calls: [] });
  expect(await inspector.tree("plain")).toStrictEqual({ ...header, runId: "plain", status: "running", calls: [] });
});

it("projects only summary fields when a custom reader lists full traces", async () => {
  const trace: RunTrace = {
    ...header,
    status: "interrupted",
    incompleteTail: true,
    events: [{ ...root, input: { value: "private" } }],
  };
  const inspector = createRunInspector({
    async *list() {
      yield Promise.resolve(trace);
    },
    read: () => Promise.resolve(trace),
  });
  const results = [];
  for await (const summary of inspector.list()) {
    results.push(summary);
  }
  expect(results).toStrictEqual([{ ...header, status: "interrupted" }]);
});

it("lists summaries alone and rechecks grants on every lookup, including after a successful read", async () => {
  const store = inMemoryRunStore();
  await store.create(header);
  await store.append("run", root);
  await store.create({ ...header, runId: "hidden" });
  const read = vi.spyOn(store, "read");
  const allowed = new Set(["run", "missing"]);
  const inspector = createRunInspector(runReader(store, id => allowed.has(id)));
  async function summaries() {
    const results = [];
    for await (const summary of inspector.list()) {
      results.push(summary);
    }
    return results;
  }
  expect(await summaries()).toEqual([{ ...header, status: "running" }]);
  expect(read).not.toHaveBeenCalled();
  expect(await inspector.tree("missing")).toBeUndefined();
  expect(await inspector.tree("run")).toBeDefined();
  allowed.clear();
  expect(await inspector.invocation("run", "root")).toBeUndefined();
  expect(await inspector.tree("run")).toBeUndefined();
  expect(await summaries()).toEqual([]);
  expect(read).toHaveBeenCalledTimes(2);
});

it("reconstructs each thread from its direct turn children in trace order", async () => {
  const inspector = inspect(
    [
      root,
      { ...child, invocationId: "a" },
      { type: "message", at: 12, invocationId: "a", message: { role: "system", text: "classify" } },
      { type: "message", at: 12, invocationId: "a", message: { role: "user", text: "ticket" } },
      {
        type: "message",
        at: 12,
        invocationId: "a",
        message: {
          role: "assistant",
          stopReason: "toolUse",
          usage,
          content: [
            { type: "text", text: "Checking" },
            { type: "toolCall", id: "lookup", name: "policy", arguments: {} },
          ],
        },
      },
      { ...child, invocationId: "b", parentId: "a", at: 12 },
      { type: "message", at: 12, invocationId: "b", message: { role: "user", text: "nested" } },
      {
        type: "message",
        at: 12,
        invocationId: "b",
        message: { role: "assistant", stopReason: "stop", usage, content: [{ type: "text", text: "ok" }] },
      },
      { type: "finished", at: 12, invocationId: "b", status: "succeeded", usage },
      {
        type: "message",
        at: 12,
        invocationId: "a",
        message: { role: "tool", callId: "lookup", name: "policy", text: "reply", isError: false },
      },
      {
        type: "message",
        at: 12,
        invocationId: "a",
        message: { role: "assistant", stopReason: "stop", usage, content: [{ type: "text", text: "answer" }] },
      },
      { type: "finished", at: 12, invocationId: "a", status: "succeeded", usage: { ...usage, totalTokens: 20 } },
      { type: "finished", at: 12, invocationId: "root", status: "succeeded" },
      { type: "ended", at: 12, status: "succeeded" },
    ],
    "succeeded",
  );
  const tree = await inspector.tree("run");
  const outer = tree?.calls[0]?.children[0];
  expect(tree?.calls[0]?.kind).toBe("invocation");
  if (outer?.kind !== "invocation") {
    throw new Error("Expected classifier");
  }
  expect(outer.children).toMatchObject([
    {
      kind: "turn",
      index: 0,
      messages: [{ role: "system" }, { role: "user" }, { role: "assistant" }, { role: "tool" }],
    },
    {
      kind: "invocation",
      invocationId: "b",
      position: 0,
      children: [{ kind: "turn", index: 0, messages: [{ text: "nested" }, { role: "assistant" }] }],
    },
    { kind: "turn", index: 1, messages: [{ role: "assistant" }] },
  ]);
  const messages = outer.children.flatMap(node => (node.kind === "turn" ? node.messages : []));
  expect(messages).toEqual((await inspector.conversation("run", "a"))?.messages);
  expect(messages.map(m => m.role)).toEqual(["system", "user", "assistant", "tool", "assistant"]);
  expect(tree?.usage?.totalTokens).toBe(30);
});

it("retains a pending prompt in the children of an interrupted invocation", async () => {
  const inspector = inspect(
    [
      root,
      { ...child, invocationId: "a" },
      { type: "message", at: 12, invocationId: "a", message: { role: "user", text: "pending" } },
    ],
    "interrupted",
    true,
  );
  expect((await inspector.tree("run"))?.calls[0]?.children[0]).toMatchObject({
    kind: "invocation",
    status: "unfinished",
    children: [{ kind: "turn", index: 0, messages: [{ role: "user", text: "pending", at: 12 }] }],
  });
  expect(await inspector.conversation("run", "a")).toMatchObject({
    runId: "run",
    invocationId: "a",
    runStatus: "interrupted",
    incompleteTail: true,
    status: "unfinished",
  });
});
