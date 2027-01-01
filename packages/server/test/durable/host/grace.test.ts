import { expect, it } from "vitest";

import { asking } from "../../support/durable/asking.ts";
import { longGraceMs, promptly } from "../../support/durable/closing.ts";
import { deafTool } from "../../support/durable/deaf-tool.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import {
  admitted,
  calls,
  deskOf,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  outline,
  patience,
  scriptOf,
  startRun,
  statusOf,
} from "../../support/durable/hosted.ts";
import { expectNothingDone } from "../../support/durable/killed.ts";
import { gate } from "../../support/durable/library.ts";
import { reachOver } from "../../support/durable/reach.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { contentHost } from "../../support/durable/sending.ts";
import { type Server, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { Handler } from "../../support/durable/world.ts";
import { repository } from "../../support/ref-workspace.js";

/** Once its first call is answered, it writes an entry, calls a task that makes a call, and makes one more itself. */
const files = {
  ...scriptOf(
    "jobs/root",
    `await tools.first({});
    await tools.set({ key: "one", value: 1 });
    const { heard } = await tools.child({});
    await tools.third({});
    return { heard };`,
    {
      first: "desk/first",
      set: ["kv/set", "with: { namespace: notes }"],
      child: "jobs/child",
      third: "desk/third",
    },
  ),
  ...scriptOf("jobs/child", "await tools.second({});\nreturn { heard: true };", { second: "desk/second" }),
};

it("a run under way as a close begins goes on in its grace, and leaves the next launch nothing to do", async () => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ first: "1", second: "2", third: "3" });
  const { connections } = desk;
  const run = await admitted(stored, await repository(files), { connections });
  desk.hold("first");
  const server = await hostedProcess(database, { connections });
  await startRun(server, run);
  await expect.poll(() => calls(desk), patience).toEqual(["first"]);
  const closed = server.ask("closeRuns", String(longGraceMs));
  // Answered after the close was asked for, so that has begun.
  await server.ask("begun");
  desk.release("first");
  expect(await promptly(closed)).toEqual({ status: "stopped" });
  expect(calls(desk)).toEqual(["first", "second", "third"]);
  expect(await statusOf(database, run.id)).toBe("SUCCESS");
  const { acquired, released } = (await server.ask("leases")) as { acquired: number; released: number };
  expect(released).toBe(acquired);
  await server.kill();
  const next = await hostedProcess(database, { connections });
  expect(await hostedOutput(next, run.id)).toEqual({ heard: true });
  await expectNothingDone(next);
});

/** A server whose two tools are called at once. */
const serverOf = (connections: Server["connections"], given: Partial<Server> = {}): Server => ({
  connections,
  tools: [],
  policy: () => true,
  checkOwner: () => Promise.resolve(),
  ...given,
});

const callingBoth: Handler = async ({ call }) => {
  await Promise.all([call("a_one", {}), call("a_two", {})]);
  return {};
};

durableTest("a run that goes on beyond the grace records no answer and sends nothing more", async ({ durable }) => {
  const { tool, waiting, aborted } = deafTool("a/one");
  const { connections, requests } = scripted({ a: [tool, toolOf("a/two")] });
  const check = gate();
  let checks = 0;
  const holdPermission: typeof contentHost.holdPermission = async (_, { binding }) => {
    // The first is for the list of the tools, and the second for the request of the call.
    if (binding.target === "a/two" && ++checks === 2) {
      await check.pass();
    }
    return true;
  };
  const server = serverOf(connections, { reach: reachOver(connections, { ...contentHost, holdPermission }) });
  const tasks = [taskOf("root", ["a/one", "a/two"])];
  const id = await startSourced(durable, server, tasks, { handlers: { root: callingBoth } });
  await expect.poll(() => [waiting.length, check.come()], patience).toEqual([1, 1]);
  const before = ["0 5", "1 5:5:0:open", "2 5:5:0:enter", "3 5:5:0/0:call", "5 5:5:0/1:call"];
  await expect.poll(() => outline(durable.database, id), patience).toEqual(before);

  const closed = durable.runs().close(4_000);
  expect(aborted).toEqual([]);
  await expect.poll(() => aborted, patience).toEqual(["a/one"]);
  check.open();
  waiting[0]?.resolve(undefined);
  expect(await closed).toEqual({ status: "stopped" });
  expect(await outline(durable.database, id)).toEqual(before);
  expect(await statusOf(durable.database, id)).toBe("PENDING");

  await durable.launch();
  durable.runs().ready();
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(requests.filter(request => !request.startsWith("list"))).toEqual(["a/one a.sentinel sentinel-1"]);
});

durableTest("a run that is asked to be cancelled in the grace of a close ends as that", async ({ durable }) => {
  const { tool, waiting, aborted } = deafTool("a/one");
  const { connections } = scripted({ a: [tool] });
  const { ask, resolution } = asking(durable.database);
  const id = await startSourced(durable, serverOf(connections), [taskOf("root", ["a/one"])]);
  await expect.poll(() => waiting, patience).toHaveLength(1);
  const closed = durable.runs().close(longGraceMs);
  expect(aborted).toEqual([]);
  await ask(id);
  expect(await resolution(id)).toBe("confirmed");
  await expect.poll(() => aborted, patience).toEqual(["a/one"]);
  waiting[0]?.resolve(undefined);
  expect(await promptly(closed)).toEqual({ status: "stopped" });
  expect(await statusOf(durable.database, id)).toBe("CANCELLED");
  await durable.launch();
  durable.runs().ready();
});
