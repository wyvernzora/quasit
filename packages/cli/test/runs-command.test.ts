import { expect, it, vi } from "vitest";

import { runsCommand } from "@quasit/cli";
import { runReader, type RunReader, type RunTrace } from "@quasit/core";

const summary = { runId: "r", cell: "route", startedAt: 1, status: "interrupted" } as const;
const input = { value: { key: null, visible: null }, redactedPaths: [["key"]] };
const child = {
  type: "started",
  parentId: "root",
  name: "lookup",
  runtime: "inference",
  revision: "pinned",
  input,
  at: 4,
} as const;
const trace: RunTrace = {
  ...summary,
  incompleteTail: true,
  events: [
    {
      type: "started",
      invocationId: "root",
      position: 0,
      name: "route",
      runtime: "typescript",
      at: 2,
      input: { redacted: true },
    },
    { ...child, invocationId: "a", position: 0 },
    { ...child, invocationId: "b", position: 1 },
    { type: "retry", invocationId: "a", reason: "provider", at: 5 },
    {
      type: "finished",
      invocationId: "b",
      at: 6,
      status: "failed",
      error: "provider",
      usage: { complete: false, input: 4 },
    },
    {
      type: "finished",
      invocationId: "a",
      at: 7,
      status: "succeeded",
      output: { value: null },
      usage: { complete: false, input: 5 },
    },
  ],
};

function fixture() {
  return {
    list: vi.fn(async function* () {
      yield Promise.resolve(trace);
    }),
    read: vi.fn((id: string) => Promise.resolve(id === "r" ? trace : undefined)),
  };
}

async function run(args: string[], reader: RunReader = fixture()) {
  const lines: string[] = [];
  const errors: string[] = [];
  const code = await runsCommand(args, reader, {
    log: (line: string) => lines.push(line),
    error: (line: string) => errors.push(line),
  });
  return { code, lines, errors };
}

async function view(...args: string[]): Promise<unknown> {
  const { code, lines, errors } = await run(["runs", ...args]);
  expect(code).toBe(0);
  expect(errors).toEqual([]);
  expect(lines).toHaveLength(1);
  return JSON.parse(lines.join(""));
}

it("prints only summary fields even when the reader lists full traces", async () => {
  const reader = fixture();
  expect(await run(["runs", "list"], reader)).toEqual({ code: 0, lines: [JSON.stringify(summary)], errors: [] });
  expect(reader.read).not.toHaveBeenCalled();
});

it("shows interrupted calls in dispatch order, their local counts and the observed total without payloads", async () => {
  const tree = await view("show", "r");
  expect(tree).toMatchObject({
    ...summary,
    incompleteTail: true,
    usage: { complete: false, input: 9 },
    calls: [
      {
        invocationId: "root",
        status: "unfinished",
        children: [
          { invocationId: "a", usage: { input: 5 }, revision: "pinned", durationMs: 3 },
          { invocationId: "b", usage: { input: 4 }, status: "failed", error: "provider" },
        ],
      },
    ],
  });
  expect(JSON.stringify(tree)).not.toContain("redacted");
});

it("selects a single invocation with its attempts, timing, redaction metadata and own outcome", async () => {
  expect(await view("inspect", "r", "a")).toEqual({
    runId: "r",
    runStatus: "interrupted",
    incompleteTail: true,
    invocationId: "a",
    parentId: "root",
    position: 0,
    name: "lookup",
    runtime: "inference",
    revision: "pinned",
    startedAt: 4,
    finishedAt: 7,
    durationMs: 3,
    retries: [{ at: 5, reason: "provider" }],
    usage: { complete: false, input: 5 },
    status: "succeeded",
    input,
    output: { value: null },
  });
  const failed = await view("inspect", "r", "b");
  expect(failed).toMatchObject({ status: "failed", error: "provider", retries: [], input });
  expect(failed).not.toHaveProperty("output");
  expect(await view("inspect", "r", "root")).toMatchObject({ input: { redacted: true }, status: "unfinished" });
});

it("gives no evidence of inaccessible runs or private reader errors", async () => {
  const reader = fixture();
  const denied = runReader(reader);
  expect(await run(["runs", "list"], denied)).toEqual({ code: 0, lines: [], errors: [] });
  expect(await run(["runs", "chat", "r", "a"], denied)).toEqual(await run(["runs", "chat", "missing", "a"]));
  expect(await run(["runs", "show", "r"], denied)).toEqual(await run(["runs", "show", "missing"]));
  expect(await run(["runs", "inspect", "r", "a"], denied)).toEqual(await run(["runs", "inspect", "missing", "a"]));
  expect(reader.read).not.toHaveBeenCalled();
  expect(await run(["runs", "inspect", "r", "missing"])).toEqual({
    code: 1,
    lines: [],
    errors: ["Invocation not found"],
  });
  reader.read.mockRejectedValueOnce(new Error("private path"));
  expect(await run(["runs", "show", "r"], reader)).toEqual({ code: 1, lines: [], errors: ["History unavailable"] });
});

it("rejects missing IDs, extra arguments and unrelated commands before reading", async () => {
  const reader = fixture();
  for (const args of [
    [],
    ["runs", "show"],
    ["runs", "inspect", "r"],
    ["runs", "chat", "r"],
    ["runs", "inspect", "", "a"],
    ["runs", "list", "x"],
    ["run", "r"],
  ]) {
    const { code, lines, errors } = await run(args, reader);
    expect(code).toBe(2);
    expect(lines).toEqual([]);
    expect(errors[0]).toContain("quasit runs inspect <runId> <invocationId>");
  }
  expect(reader.list).not.toHaveBeenCalled();
  expect(reader.read).not.toHaveBeenCalled();
});

it("keeps interleaved conversation prefixes separate and marks unfinished calls", async () => {
  const reader = fixture();
  const interrupted: RunTrace = {
    ...trace,
    events: [
      ...trace.events,
      { type: "message", invocationId: "root", at: 9, message: { role: "user", text: "parent" } },
      { type: "message", invocationId: "a", at: 9, message: { role: "user", text: "nested" } },
    ],
  };
  reader.read.mockResolvedValue(interrupted);
  const result = await run(["runs", "chat", "r", "root"], reader);
  expect(JSON.parse(result.lines.join(""))).toEqual({
    runId: "r",
    invocationId: "root",
    runStatus: "interrupted",
    status: "unfinished",
    incompleteTail: true,
    messages: [{ role: "user", text: "parent", at: 9 }],
  });
});
