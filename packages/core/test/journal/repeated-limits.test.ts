import { expect, it } from "vitest";

import type { JsonObject, TaskLimits, TokenUsage } from "@quasit/core";

import { limited } from "../support/journal-world.js";
import { hostTool } from "../support/journal.js";
import { costing, inTurn, repeated, told, toolBindings } from "../support/repeating.js";
import { type Handler, task } from "../support/test-run.js";

/** What each task noted of its calls and its limits. */
const noting =
  (seen: unknown[], name: string, ...calls: [string, JsonObject][]): Handler =>
  async ({ call, limits }) => {
    const { maxBytes, maxConcurrency } = limits;
    seen.push({ name, maxBytes, maxConcurrency });
    const ends = await Promise.all(calls.map(([alias, input]) => told(call(alias, input))));
    seen.push({ name, ends });
    return {};
  };

const pair = [
  task("root", [...toolBindings, { alias: "child", target: "child" }, { alias: "other", target: "other" }]),
  task("child", toolBindings),
  task("other", toolBindings),
];
const answered = "answered";

interface Boundary {
  readonly name: string;
  readonly limits: Readonly<Record<string, Partial<TaskLimits>>>;
  /** What the root calls beside `child`. */
  readonly second?: "fails" | "other";
  readonly ends: Readonly<Record<string, string[]>>;
}

it.each<Boundary>([
  {
    // The two that the root made before `child` began count already.
    name: "the last call",
    limits: { root: { maxToolCalls: 3 } },
    ends: { child: [answered, "Tool call budget exhausted"], root: [answered, answered] },
  },
  {
    name: "the last level",
    limits: { root: { maxDepth: 1 } },
    ends: { child: ["Call depth exhausted", "Call depth exhausted"], root: [answered, answered] },
  },
  {
    name: "a task without slots",
    limits: { child: { maxConcurrency: 0 } },
    second: "other",
    ends: {
      child: ["Concurrent calls not allowed", "Concurrent calls not allowed"],
      other: [answered, answered],
      root: [answered, answered],
    },
  },
  {
    name: "a tightened sibling",
    limits: { child: { maxToolCalls: 1 } },
    second: "other",
    ends: { child: [answered, "Tool call budget exhausted"], other: [answered, answered], root: [answered, answered] },
  },
])("refuses the same calls at $name", async ({ limits, second = "fails", ends }) => {
  const { seen } = await repeated(({ seen, ran }) => {
    const twice = (name: string) => noting(seen, name, ["answers", {}], ["answers", {}]);
    const handlers = {
      root: noting(seen, "root", ["child", {}], [second, {}]),
      child: twice("child"),
      other: twice("other"),
    };
    return {
      revisions: pair.map(one => limited(one, limits[one.manifest.name] ?? {})),
      handlers,
      tools: costing(ran).map(tool =>
        tool.contract.name === "t/fails" ? hostTool("t/fails", () => Promise.resolve({})) : tool,
      ),
    };
  });
  const noted = seen.filter((one): one is { name: string; ends: string[] } => "ends" in (one as object));
  expect(Object.fromEntries(noted.map(one => [one.name, one.ends]))).toEqual(ends);
});

it("counts the input of a call that waits, and gives a task its own slots", async () => {
  const { seen } = await repeated(({ seen, ran }) => ({
    revisions: pair.map(one =>
      one.manifest.name === "root" ? limited(one, { maxBytes: 100, maxConcurrency: 1 }) : one,
    ),
    handlers: {
      root: noting(seen, "root", ["child", {}], ["fails", { text: "waits" }]),
      child: noting(seen, "child"),
    },
    tools: costing(ran),
    limits: { maxConcurrency: 5 },
  }));
  expect(seen.slice(0, 2)).toEqual([
    { name: "root", maxBytes: 98, maxConcurrency: 1 },
    { name: "child", maxBytes: 98 - 2 - 16, maxConcurrency: 5 },
  ]);
});

// The breakdowns overlap: 2 of input, the larger of 5 and 3, and 1 written to the cache.
const partial: TokenUsage = { complete: false, input: 2, output: 5, reasoning: 3, cacheWrite: 1, cacheWrite1h: 1 };

/** Asks a model once, says so, and calls a tool. */
const asking =
  (seen: unknown[], late?: TokenUsage): Handler =>
  async context => {
    context.reserveModelRequest?.();
    seen.push("asked");
    try {
      context.emit({ type: "usage", usage: partial });
    } finally {
      if (late) {
        context.emit({ type: "usage", usage: late });
      }
    }
    context.emit({ type: "progress", text: "ééé" });
    await context.call("answers", {});
    seen.push("done");
    return {};
  };

const thrice = inTurn(["child", {}], ["child", {}], ["child", {}]);
const asked = (times: number, done: number) => [
  ...Array.from({ length: done }, () => ["asked", "done"]).flat(),
  ...Array.from({ length: times - done }, () => "asked"),
];

it.each<[string, Partial<TaskLimits>, string[], boolean]>([
  ["one token short of the second request's", { maxTokens: 15 }, asked(2, 1), false],
  ["the tokens of two requests", { maxTokens: 16 }, asked(2, 2), false],
  ["one token more than two requests take", { maxTokens: 17 }, asked(3, 2), false],
  ["the tokens of all three requests", { maxTokens: 24 }, asked(3, 3), true],
  ["two requests", { maxModelRequests: 2 }, asked(2, 2), false],
  ["three requests", { maxModelRequests: 3 }, asked(3, 3), true],
  // Each of the three takes 2 bytes of input, 6 of progress, 9 for its call and 2 of output, and the root another 4.
  ["one byte short of all that is said", { maxBytes: 60 }, asked(3, 3), false],
  ["the bytes of all that is said", { maxBytes: 61 }, asked(3, 3), true],
])("spends the same on model requests and progress under a limit of %s", async (_, limits, expected, succeeds) => {
  const { seen, end } = await repeated(({ seen, ran }) => ({
    revisions: pair,
    handlers: { root: thrice, child: asking(seen) },
    tools: costing(ran),
    limits,
  }));
  expect(seen).toEqual(expected);
  expect("output" in end).toBe(succeeds);
});

it.each([
  [24, asked(2, 0), false],
  [25, asked(3, 0), false],
  [36, asked(3, 0), true],
])(
  "counts what a stopped task reports to the task above it, under %i tokens",
  async (maxTokens, expected, succeeds) => {
    const late: TokenUsage = { complete: false, totalTokens: 4 };
    const { seen, end } = await repeated(({ seen, ran }) => ({
      revisions: pair.map(one => (one.manifest.name === "child" ? limited(one, { maxTokens: 5 }) : one)),
      handlers: { root: thrice, child: asking(seen, late) },
      tools: costing(ran),
      limits: { maxTokens },
    }));
    expect(seen).toEqual(expected);
    expect("output" in end).toBe(succeeds);
  },
);
