import { expect, it } from "vitest";

import type { TokenUsage } from "@quasit/core";

import { buildRunTree } from "../../../../dist/durable/history/tree/build.js";
import type { RunFact, TurnFact } from "../../../../dist/durable/history/tree/facts.js";
import { spendByHour } from "../../../../dist/durable/history/tree/spend.js";

import { close, invocation, retry, run, shown, start, tokens, turn } from "./facts.js";

const succeeded = run({ status: "succeeded", endedAt: start + 9 });
const execution = { kind: "run", id: "run-1" } as const;

it("counts usage once when the end restates it and a replay repeats it", () => {
  const prefix = [invocation("0"), turn("0", 0, { usage: tokens(10, 2) })];
  const end = close("0", { attempts: [{ attempt: 0, usage: tokens(10, 2) }] });
  const sample = { execution, path: "0", attempt: 0, at: start, usedTokens: 12 };
  const once = buildRunTree(succeeded, [...prefix, end], shown);
  expect(once.usage).toEqual(tokens(10, 2));
  expect(buildRunTree(succeeded, [...prefix, ...prefix, end, end], shown)).toEqual(once);
  expect(spendByHour([sample, sample])).toEqual([{ from: start, requests: 1, tokens: 12, complete: true }]);
});

it("shows a closed sibling beside one whose result is missing", () => {
  const facts = [
    invocation("0"),
    turn("0", 0, { usage: tokens(10, 2) }),
    invocation("0/0", { callId: "call-a" }),
    invocation("0/1", { callId: "call-b" }),
    close("0/1", { output: { captured: true, value: { found: 3 } } }),
  ];
  const calls = [
    { path: "0/0", callId: "call-a", status: "unfinished" },
    { path: "0/1", callId: "call-b", status: "succeeded", output: { value: { found: 3 } } },
  ];
  const partial = { ...tokens(10, 2), complete: false };

  const active = buildRunTree(run(), facts, shown);
  expect(active).toMatchObject({ usage: partial, calls: [{ children: [{ kind: "turn" }, ...calls] }] });
  expect(JSON.stringify(active)).not.toContain("incomplete");

  const interrupted = buildRunTree(run({ status: "interrupted" }), facts, shown);
  const [missing, closed] = calls;
  expect(interrupted).toMatchObject({
    status: "interrupted",
    incomplete: true,
    usage: partial,
    calls: [{ incomplete: true, children: [{ kind: "turn" }, { ...missing, incomplete: true }, closed] }],
  });
  expect(interrupted.calls[0]?.children[1]).not.toHaveProperty("finishedAt");
  expect(interrupted.calls[0]?.children[2]).not.toHaveProperty("incomplete");
});

it("does not wait for a call whose caller has ended", () => {
  const calls = ["0", "0/0", "0/0/0", "0/0/0/0"].map(path => invocation(path));
  const facts = [...calls, close("0/0", { status: "cancelled" })];
  const tree = buildRunTree(run(), facts, shown);
  expect(tree.incomplete).toBe(true);
  const lost = { status: "unfinished", incomplete: true };
  expect(tree.calls).toMatchObject([{ children: [{ children: [{ ...lost, children: [lost] }] }] }]);
  expect(tree.calls[0]).not.toHaveProperty("incomplete");
});

/** A model's task that calls another, which tries again. Only the first turn was captured. */
const nested = [
  invocation("0", { input: { captured: true, value: "secret input" } }),
  turn("0", 0, {
    usage: tokens(1, 1),
    messages: {
      captured: true,
      value: [
        {
          role: "assistant",
          at: start,
          stopReason: "toolUse",
          content: [
            { type: "toolCall", id: "call-a", name: "tool", arguments: { q: "secret argument" } },
            { type: "toolCall", id: "call-never-run", name: "tool", arguments: {} },
          ],
        },
      ],
    },
  }),
  invocation("0/0", { callId: "call-a" }),
  retry("0/0", 1),
  turn("0/0", 0, { attempt: 1, usage: tokens(2, 2) }),
  close("0/0", {
    status: "failed",
    error: "tool",
    errorText: { captured: true, value: "secret report" },
    attempts: [{ attempt: 0, usage: tokens(4, 4) }],
  }),
  turn("0", 1, {
    usage: tokens(8, 8),
    messages: { captured: false, value: [{ role: "user", text: "uncaptured", at: start }] },
  }),
  close("0", { output: { captured: false, value: "uncaptured output" } }),
];

it("keeps calls, turns and retries under their own invocation in the order of issue", () => {
  const tree = buildRunTree(succeeded, nested, shown);
  expect(tree).toMatchObject({
    usage: tokens(15, 15),
    calls: [
      {
        path: "0",
        input: { value: "secret input" },
        output: { redacted: true },
        usage: tokens(9, 9),
        children: [
          { kind: "turn", index: 0, messages: { value: [{ role: "assistant" }] } },
          {
            path: "0/0",
            callId: "call-a",
            error: "tool",
            errorText: { value: "secret report" },
            retries: [{ attempt: 1, at: start, reason: "provider" }],
            usage: tokens(6, 6),
            children: [{ kind: "turn", index: 0, attempt: 1, messages: { redacted: true } }],
          },
          { kind: "turn", index: 1, messages: { redacted: true } },
        ],
      },
    ],
  });
  expect(tree).not.toHaveProperty("incomplete");
  expect(JSON.stringify(tree)).not.toContain("uncaptured");
  expect(buildRunTree(succeeded, [...nested, ...nested], shown)).toEqual(tree);
});

it("shows a turn as a turn whatever else its fact carries", () => {
  const extended = { ...turn("0", 0), fact: "metadata" };
  const tree = buildRunTree(run(), [invocation("0"), extended], shown);
  expect(tree.calls[0]?.children).toMatchObject([{ kind: "turn", index: 0 }]);
});

it("shows only the content that the viewer may see now", () => {
  const trace = Object.assign(run({ status: "succeeded" }), { events: ["secret event"] });
  const text = (conversation: boolean, payloads: boolean) =>
    JSON.stringify(buildRunTree(trace, nested, { conversation, payloads })).match(/secret \w+|uncaptured/g);
  expect(text(false, false)).toBeNull();
  expect(text(true, false)).toEqual(["secret argument"]);
  expect(text(false, true)).toEqual(["secret input", "secret report"]);
});

it("keeps the failure of a run that ended before its first call", () => {
  const failed = run({ status: "failed", endedAt: start + 1, error: "invalid" });
  expect(buildRunTree(failed, [], shown)).toEqual({ ...failed, calls: [] });
  const tree = buildRunTree(failed, [invocation("0"), close("0", { status: "failed", error: "invalid" })], shown);
  expect(tree).toMatchObject({ ...failed, calls: [{ status: "failed", error: "invalid", children: [] }] });
  expect(tree).not.toHaveProperty("usage");
  expect(tree).not.toHaveProperty("incomplete");
});

it.each<[string, TurnFact[], object]>([
  ["is zero", [turn("0", 0, { usage: tokens(0, 0) })], tokens(0, 0)],
  ["is unknown", [turn("0", 0)], { complete: false }],
  [
    "is unknown for one turn",
    [turn("0", 0, { usage: tokens(3, 0) }), turn("0", 1)],
    { ...tokens(3, 0), complete: false },
  ],
])("tells that usage %s", (_, turns, usage) => {
  const tree = buildRunTree(succeeded, [invocation("0"), ...turns, close("0")], shown);
  expect(tree.usage).toEqual(usage);
  expect(tree.calls[0]?.usage).toEqual(usage);
  expect(tree).not.toHaveProperty("incomplete");
});

const root = invocation("0");
const used = turn("0", 0, { usage: tokens(1, 1) });

it.each<[string, RunFact[]]>([
  ["no root", []],
  ["no root under a call", [invocation("0/0"), close("0/0")]],
  ["a turn of an unknown call", [root, turn("0/0", 0), close("0")]],
  ["a call without its caller", [root, invocation("0/1/0"), close("0/1/0"), close("0")]],
  ["a missing turn", [root, turn("0", 1), close("0")]],
  ["another usage of one attempt", [root, used, close("0", { attempts: [{ attempt: 0, usage: tokens(1, 2) }] }), used]],
  ["two ends", [root, used, close("0"), close("0", { status: "failed" })]],
  ["two calls at one place", [root, used, { ...root, name: "other" }, close("0")]],
])("flags a run with %s as incomplete", (_, facts) => {
  expect(buildRunTree(succeeded, facts, shown)).toMatchObject({ incomplete: true, usage: { complete: false } });
});

it("shows no call that is at no place", () => {
  const tree = buildRunTree(succeeded, [root, invocation("0/01"), close("0/01"), close("0")], shown);
  expect(tree).toMatchObject({ incomplete: true, calls: [{ path: "0", children: [] }] });
  expect(tree.calls).toHaveLength(1);
});

it.each<[string, RunFact[]]>([
  ["whose two turns used the same for one attempt", [used, { ...used, index: 1 }]],
  ["with an attempt in two turns, of which one has no usage", [used, turn("0", 1, { attempt: 0 })]],
  ["with a retry that leads to the attempt of an earlier turn", [used, retry("0", 0)]],
  ["with a retry that leads to the first attempt", [retry("0", 0), used]],
  ["whose attempts go backwards", [turn("0", 0, { attempt: 1, usage: tokens(1, 1) }), { ...used, index: 1 }]],
  ["whose turn is told in two ways", [used, { ...used, messages: { captured: false, value: [] } }]],
  [
    "whose retry is told in two ways",
    [used, retry("0", 1), { ...retry("0", 1), reason: "batch" }, { ...used, index: 1, attempt: 1 }],
  ],
  ["whose first attempt is missing", [turn("0", 0, { attempt: 1, usage: tokens(1, 1) })]],
  [
    "whose attempts are not numbers of requests",
    [close("0", { attempts: [0, 2, -1].map(attempt => ({ ...used, attempt })) })],
  ],
])("flags an invocation %s", (_, details) => {
  const doubtful = { incomplete: true, usage: { complete: false } };
  const tree = buildRunTree(succeeded, [root, ...details, close("0")], shown);
  expect(tree).toMatchObject({ ...doubtful, calls: [doubtful] });
});

it("does not take an interrupted run without facts for one that used nothing", () => {
  const interrupted = run({ status: "interrupted" });
  const unknown = { incomplete: true, usage: { complete: false }, calls: [] };
  expect(buildRunTree(interrupted, [], shown)).toEqual({ ...interrupted, ...unknown });
});

it("flags an invocation that something was told of before it began", () => {
  const doubtful = { incomplete: true, usage: { ...tokens(1, 1), complete: false } };
  const tree = buildRunTree(succeeded, [used, root, close("0")], shown);
  expect(tree).toMatchObject({ ...doubtful, calls: [{ ...doubtful, children: [] }] });
});

it("hides payloads that the run was not allowed to record", () => {
  const hidden = { captured: false, value: "uncaptured" } as const;
  const facts = [
    invocation("0", { input: hidden }),
    close("0", { status: "failed", output: hidden, errorText: hidden }),
  ];
  const [node] = buildRunTree(succeeded, facts, shown).calls;
  const redacted = { redacted: true };
  expect(node).toMatchObject({ input: redacted, output: redacted, errorText: redacted });
});

it("keeps the first of two ends and of two usages", () => {
  const attempts = [{ attempt: 0, usage: tokens(2, 2) }];
  const facts = [root, used, close("0", { attempts }), close("0", { status: "failed", at: start + 9 })];
  const usage = { ...tokens(1, 1), complete: false };
  const { calls } = buildRunTree(succeeded, facts, shown);
  expect(calls).toMatchObject([{ status: "succeeded", finishedAt: start + 5, usage }]);
});

it("accepts a turn that was tried again", () => {
  const again = turn("0", 0, { attempt: 1, usage: tokens(1, 1) });
  const tree = buildRunTree(succeeded, [root, used, retry("0", 1), again, close("0")], shown);
  expect(tree).toMatchObject({ usage: tokens(2, 2), calls: [{ children: [{ attempt: 0 }, { attempt: 1 }] }] });
  expect(tree).not.toHaveProperty("incomplete");
});

it.each<[string, (TokenUsage | undefined)[]]>([
  ["keeps a known usage when a later report has none", [tokens(1, 1), undefined]],
  ["completes a partial usage from a later report", [{ input: 1, complete: false }, tokens(1, 1)]],
])("%s", (_, usages) => {
  const attempts = usages.map(usage => ({ attempt: 0, ...(usage && { usage }) }));
  expect(buildRunTree(succeeded, [root, close("0", { attempts })], shown).usage).toEqual(tokens(1, 1));
});
