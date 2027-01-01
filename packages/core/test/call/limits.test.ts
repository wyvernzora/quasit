import { expect, it } from "vitest";

import { codes, type JsonObject, QuasitError, type TaskLimits } from "@quasit/core";

import { attempt, ending } from "../support/journal.js";
import { callsOf } from "../support/recording/observations.js";
import { fixture } from "../support/served/budget.js";
import { taskTree } from "../support/task-tree.js";

type Concurrency = Pick<Partial<TaskLimits>, "maxConcurrency">;

it.each<[Concurrency, Concurrency, Concurrency, number[]]>([
  [{ maxConcurrency: 4 }, { maxConcurrency: 1 }, {}, [1, 4, 4]],
  [{ maxConcurrency: 4 }, {}, { maxConcurrency: 1 }, [4, 1, 4]],
  [{ maxConcurrency: 3 }, {}, { maxConcurrency: 100 }, [3, 3, 3]],
  [{ maxConcurrency: 4 }, { maxConcurrency: 1 }, { maxConcurrency: 2 }, [1, 2, 4]],
])("tells each task its own slots under ceiling %j with root %j and child %j", async (host, root, child, expected) => {
  const seen: number[] = [];
  const next: Record<string, string> = { root: "child", child: "grandchild" };
  const tree = taskTree(
    ({ call, limits }, name) => {
      seen.push(limits.maxConcurrency);
      const alias = next[name];
      return alias ? call(alias, {}) : Promise.resolve({});
    },
    { host, root, child },
  );
  await expect(attempt(tree).result).resolves.toEqual({});
  expect(seen).toEqual(expected);
});

it("counts a waiting call against maxToolCalls when it is made, even if it never runs", async () => {
  const left: Record<string, number> = {};
  const entered = Promise.withResolvers<undefined>();
  const revoked = Promise.withResolvers<JsonObject>();
  const tree = taskTree(
    async (handle, name) => {
      if (name === "root") {
        left.rootBefore = handle.limits.maxToolCalls;
        await handle.call("child", {});
        left.rootAfter = handle.limits.maxToolCalls;
        return {};
      }
      void handle.call("write", {}).catch(() => undefined);
      left.childRunning = handle.limits.maxToolCalls;
      // The child returns while this call still waits, so it never begins.
      void handle.call("write", {}).catch(() => undefined);
      left.childWaiting = handle.limits.maxToolCalls;
      await entered.promise;
      return {};
    },
    { host: { maxConcurrency: 1, maxToolCalls: 10 } },
  );
  tree.write.mockImplementation((_, signal) => {
    signal.addEventListener("abort", () => {
      revoked.resolve({});
    });
    entered.resolve(undefined);
    return revoked.promise;
  });
  const { result, journal } = attempt(tree);
  await expect(result).resolves.toEqual({});
  expect(tree.write).toHaveBeenCalledOnce();
  expect(left).toEqual({ rootBefore: 10, childRunning: 8, childWaiting: 7, rootAfter: 7 });
  // The call that was made and the one that never began are recorded alike.
  const written = callsOf(journal.records, "storage/write").map(({ answer }) => answer?.body);
  expect(written).toMatchObject(Array(2).fill({ status: "cancelled", error: codes.cancelled }));
});

it.each([codes.invalid, codes.limit])("cancels a waiter whose caller throws its own %s failure", async code => {
  const ran: unknown[] = [];
  const entered = Promise.withResolvers<undefined>();
  const finish = Promise.withResolvers<JsonObject>();
  let queued: Promise<unknown> = Promise.resolve();
  const tree = taskTree(
    async ({ call }, name, input) => {
      if (name === "child") {
        ran.push(input.n);
        entered.resolve(undefined);
        return finish.promise;
      }
      void call("child", { n: 0 }).catch(() => undefined);
      queued = call("child", { n: 1 }).catch((error: unknown) => error);
      await entered.promise;
      throw new QuasitError(code, "Caller failed");
    },
    { host: { maxConcurrency: 1 } },
  );
  const { result, settled, journal } = attempt(tree);
  await entered.promise;
  // It hears of it while the first call still goes on.
  expect(await queued).toMatchObject({ code: codes.cancelled });
  finish.resolve({});
  expect(await ending(result)).toMatchObject({ code });
  await settled;
  expect(ran).toEqual([0]);
  expect(callsOf(journal.records, "child").map(({ issue, answer }) => [issue.body.input, answer?.body.status])).toEqual(
    [
      [{ n: 0 }, "cancelled"],
      [{ n: 1 }, "cancelled"],
    ],
  );
});

it("charges a child's input once, so a child whose input takes most of the byte budget still runs", async () => {
  // The root's input takes 2 bytes and the child's 61, which leaves 37 for the child's own output of 2.
  const tree = taskTree(async ({ call }, name) => (name === "root" ? call("child", { text: "x".repeat(50) }) : {}), {
    host: { maxBytes: 100 },
  });
  await expect(attempt(tree).result).resolves.toEqual({});
});

it("makes no call of the served engine once a tool has answered with more bytes than are left", async () => {
  const { engine, write } = fixture(
    async ({ call }) => {
      void call("write", {}).catch(() => undefined);
      await Promise.resolve();
      return call("write", {});
    },
    { maxBytes: 50 },
  );
  write.mockResolvedValue({ text: "x".repeat(100) });
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.limit });
  expect(write).toHaveBeenCalledOnce();
  await engine.close();
});
