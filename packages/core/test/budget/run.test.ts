import { expect, it, onTestFinished, vi } from "vitest";

import { codes, type Journal, type JsonObject, limitsFor } from "@quasit/core";

import { RunBudget } from "../../dist/budget/run.js";
import { goOn, latch } from "../support/held.js";
import { attempt, attemptOn, ending, issuedAt, outline } from "../support/journal.js";
import { doubled } from "../support/nested.js";
import { callsOf } from "../support/recording/observations.js";
import { taskTree } from "../support/task-tree.js";

/** Evaluate a tree, also to the end of its drivers. */
async function evaluate(tree: ReturnType<typeof taskTree>, input: JsonObject = {}) {
  const { result, settled, opened, journal } = attempt(tree, [], { input });
  const ended = await ending(result);
  await settled;
  return { ended, opened, records: journal.records };
}

it("reserves the last call once across siblings and resets capacity for a new run", async () => {
  const outcomes: unknown[] = [];
  const tree = taskTree(
    async ({ call }, name) => {
      if (name === "child") {
        return call("write", {});
      }
      outcomes.push(await Promise.allSettled([call("child", {}), call("child", {})]));
      return {};
    },
    { host: { maxToolCalls: 3 } },
  );
  for (let run = 0; run < 2; run++) {
    const { ended, records } = await evaluate(tree);
    expect(ended).toEqual({});
    const written = callsOf(records, "storage/write").map(({ answer }) => answer?.body);
    expect(written).toMatchObject([{ status: "succeeded" }, { status: "failed", error: codes.limit }]);
  }
  const outcome = [{ status: "fulfilled" }, { status: "rejected", reason: { code: codes.limit } }];
  expect(outcomes).toMatchObject([outcome, outcome]);
  expect(tree.write).toHaveBeenCalledTimes(2);
});

it.each([
  [{ maxDepth: 1 }, codes.limit],
  [{ maxToolCalls: 1 }, codes.limit],
] as const)("rejects nested work promptly with %j", async (host, code) => {
  const tree = taskTree(({ call }, name) => call(name === "root" ? "child" : "write", {}), { host });
  expect((await evaluate(tree)).ended).toMatchObject({ code });
  expect(tree.write).not.toHaveBeenCalled();
});

it("begins no other call while a child is disposed, and then goes on with the next", async () => {
  const held = latch();
  const tree = taskTree(
    async ({ call }, name) => {
      if (name === "child") {
        return {};
      }
      const child = call("child", {});
      await held.reached;
      const waiting = call("write", {});
      await goOn();
      expect(tree.write).not.toHaveBeenCalled();
      held.resolve(undefined);
      await child;
      return waiting;
    },
    { host: { maxConcurrency: 1 } },
  );
  const disposing = (name: string) => (name === "child" ? held.pass() : Promise.resolve());
  await expect(attempt({ ...tree, disposing }).result).resolves.toEqual({});
  expect(tree.write).toHaveBeenCalledOnce();
});

it("honors tighter subtree limits without exhausting siblings", async () => {
  const tree = taskTree(
    async ({ call, limits }, name) => {
      if (name === "child") {
        expect(limits).toMatchObject({ maxDepth: 1, maxConcurrency: 2, maxToolCalls: 0, maxModelRequests: 2 });
        return call("write", {});
      }
      await expect(call("child", {})).rejects.toMatchObject({ code: codes.limit });
      return call("write", {});
    },
    {
      host: { maxDepth: 2, maxConcurrency: 2, maxModelRequests: 2 },
      child: { maxToolCalls: 0, maxModelRequests: 10 },
    },
  );
  expect((await evaluate(tree)).ended).toEqual({});
  expect(tree.write).toHaveBeenCalledOnce();
});

it("reserves provider attempts before two children can spend the last request", async () => {
  const requested = vi.fn();
  const tree = taskTree(
    async (handle, name) => {
      if (name === "root") {
        await Promise.all([handle.call("child", {}), handle.call("child", {})]);
      } else {
        handle.reserveModelRequest?.();
        requested();
      }
      return {};
    },
    { host: { maxModelRequests: 1 } },
  );
  expect((await evaluate(tree)).ended).toMatchObject({ code: codes.limit });
  expect(requested).toHaveBeenCalledOnce();
});

it("charges each reported token once, including partial usage, even when a driver catches the error", async () => {
  const left: number[] = [];
  const tree = taskTree(
    async (handle, name) => {
      if (name === "child") {
        handle.emit({
          type: "usage",
          usage: { complete: true, input: 1, output: 2, reasoning: 1, cacheRead: 1, cacheWrite: 1, totalTokens: 5 },
        });
      } else {
        await handle.call("child", {});
        left.push(handle.limits.maxTokens);
        handle.emit({ type: "usage", usage: { complete: false, input: 2, output: 2, reasoning: 2, cacheWrite1h: 1 } });
        left.push(handle.limits.maxTokens);
        expect(() => {
          handle.emit({ type: "usage", usage: { complete: false, input: 1 } });
        }).toThrow();
      }
      return {};
    },
    { host: { maxTokens: 10 } },
  );
  expect((await evaluate(tree)).ended).toMatchObject({ code: codes.limit });
  expect(left).toEqual([5, 0]);
});

it("counts compact UTF-8 JSON and progress once across root, task and host boundaries", async () => {
  const data = { "🔑": [true, null, -1, { q: '"' }] };
  const bytes = Buffer.byteLength(JSON.stringify(data)) * 6 + 4;
  for (const maxBytes of [bytes, bytes - 1]) {
    const tree = taskTree(
      (handle, name, input) => {
        if (name === "root") {
          handle.emit({ type: "progress", text: "📦" });
        }
        return handle.call(name === "root" ? "child" : "write", input);
      },
      { host: { maxBytes } },
    );
    const { ended } = await evaluate(tree, data);
    if (maxBytes === bytes) {
      expect(ended).toEqual(data);
    } else {
      expect(ended).toMatchObject({ code: codes.limit });
    }
  }
});

it("rejects an oversized repeated subtree before opening without expanding it", async () => {
  // The root's input is named before it is charged, so what bounds the text of a name is the journal. This one has none.
  const journal: Journal = {
    saved: new Map(),
    name: ({ kind, path }) => `${kind} ${path}`,
    record: async (_position, _name, _step, write) => ({ ...(await write(issuedAt)), at: issuedAt }),
  };
  const tree = taskTree(() => Promise.resolve({}));
  const { result, opened } = attemptOn(tree, journal, { input: doubled(45) });
  await expect(result).rejects.toMatchObject({ code: codes.limit });
  expect(opened).toEqual([]);
});

it("does not spend a parent request when the child cannot reserve it", async () => {
  const tree = taskTree(
    async (handle, name) => {
      if (name === "root") {
        await expect(handle.call("child", {})).rejects.toMatchObject({ code: codes.limit });
      }
      handle.reserveModelRequest?.();
      return {};
    },
    { host: { maxModelRequests: 1 }, child: { maxModelRequests: 0 } },
  );
  expect((await evaluate(tree)).ended).toEqual({});
});

it("ends a run with invalid ceilings or no time before opening", async () => {
  for (const maxDepth of [NaN, Infinity, -1, 1.5]) {
    const { ended, opened } = await evaluate(taskTree(() => Promise.resolve({}), { host: { maxDepth } }));
    expect(ended).toMatchObject({ code: codes.invalid });
    expect(opened).toEqual([]);
  }
  const { ended, opened, records } = await evaluate(taskTree(() => Promise.resolve({}), { host: { timeoutMs: 0 } }));
  expect(ended).toMatchObject({ code: codes.timeout });
  expect(opened).toEqual([]);
  expect(outline(records)).toEqual(["0 open 0", "1 close 0 failed"]);
});

it("uses known categories as a floor when the harness fills an absent total with zero", async () => {
  const tree = taskTree(
    handle => {
      handle.emit({
        type: "usage",
        usage: { complete: true, totalTokens: 0, input: 10000, output: 200, cacheRead: 0, cacheWrite: 0 },
      });
      return Promise.resolve({});
    },
    { host: { maxTokens: 10 } },
  );
  expect((await evaluate(tree)).ended).toMatchObject({ code: codes.limit });
});

it("gives a root invocation under no limits the default ceilings that count usage", async () => {
  let seen: JsonObject = {};
  const tree = taskTree(({ limits }) => {
    seen = { ...limits };
    return Promise.resolve({});
  });
  await evaluate(tree);
  // The root input `{}` has already been charged its 2 bytes.
  expect(seen).toMatchObject({
    maxToolCalls: 100000,
    maxModelRequests: 10000,
    maxTokens: 100000000,
    maxBytes: 67108862,
  });
});

it("leaves no deadline timer behind for a child call refused for its input's size", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const tree = taskTree(
    async ({ call }, name) => {
      if (name !== "root") {
        return {};
      }
      await expect(call("child", {})).rejects.toMatchObject({ code: codes.limit });
      return {};
    },
    { child: { maxBytes: 1 } },
  );
  const { ended, opened } = await evaluate(tree);
  expect(ended).toEqual({});
  expect(opened).toEqual(["root"]);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["the process", "the host"])(
  "a child refused as it is made leaves no timer, by the clock of %s",
  async whose => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });
    let isOver = false;
    // The parent's time ends right after the child's timer was armed.
    const now = () => {
      isOver ||= vi.getTimerCount() > 1;
      return isOver ? 1000 : 0;
    };
    const isHosts = whose === "the host";
    if (!isHosts) {
      vi.spyOn(performance, "now").mockImplementation(now);
    }
    const counting = isHosts ? { clock: { now } } : {};
    const parent = new RunBudget(limitsFor({ timeoutMs: 1000 }), new AbortController().signal, undefined, counting);
    expect(() => parent.child()).toThrow(expect.objectContaining({ code: codes.timeout }));
    await parent.deadline.observe(Promise.resolve({}));
    expect(vi.getTimerCount()).toBe(0);
  },
);
