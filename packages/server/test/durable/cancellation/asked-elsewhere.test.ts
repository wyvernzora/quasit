import { expect, it } from "vitest";

import { asking } from "../../support/durable/asking.ts";
import { facts } from "../../support/durable/cancelling.ts";
import { durableProcess } from "../../support/durable/child.ts";
import {
  admitted,
  calls,
  deskOf,
  hostedDatabase,
  hostedOutput,
  outline,
  patience,
  scriptOf,
  startRun,
} from "../../support/durable/hosted.ts";
import { repository } from "../../support/ref-workspace.js";

/** Makes its second call once it has the answer to its first, and would end well whatever that fails with. */
const files = scriptOf(
  "jobs/root",
  `await tools.first({});
  return { second: await tools.second({}).then(() => "answered", () => "failed") };`,
  { first: "desk/first", second: "desk/second" },
);

const cancelled = { status: "CANCELLED", owner: null, resolution: "confirmed", actor: "ada" };

/** A host that lets no run begin yet, with a run on its queue and a server of this process that the run calls. */
async function queued() {
  const stored = await hostedDatabase();
  const desk = await deskOf({ first: "one", second: "two" });
  const { connections } = desk;
  const workspace = await repository(files);
  const server = durableProcess();
  await server.ask("host", stored.database, { connections });
  const start = async () => {
    const run = await admitted(stored, workspace, { connections });
    await startRun(server, run);
    return run.id;
  };
  return { database: stored.database, desk, server, start, ...asking(stored.database) };
}

it("a host that goes on after a request was made sends nothing more for the run", async () => {
  const { database, desk, server, start, ask, resolution } = await queued();
  desk.hold("first");
  const id = await start();
  await server.ask("ready");
  await expect.poll(() => calls(desk), patience).toEqual(["first"]);
  const before = await outline(database, id);
  server.pause();
  await ask(id);
  desk.release("first");
  server.resume();
  expect(await resolution(id)).toBe("confirmed");
  expect(await facts(database, id)).toEqual(cancelled);
  await expect(server.ask("result", id)).rejects.toThrow("cancelled");
  const neighbour = await start();
  await expect(hostedOutput(server, neighbour)).resolves.toEqual({ second: "answered" });
  expect(calls(desk)).toEqual(["first", "first", "second"]);
  // The answer that came as the host stood still may be stored, and nothing but the opening of the next call after it.
  const steps = await outline(database, id);
  expect(steps.slice(0, before.length)).toEqual(before);
  expect(steps.slice(before.length).filter(step => !/:(result|call)$/.test(step))).toEqual([]);
  expect(await server.ask("closeRuns", "10000")).toEqual({ status: "stopped" });
  const { acquired, released } = (await server.ask("leases")) as { acquired: number; released: number };
  expect(released).toBe(acquired);
  expect(server.output()).not.toContain('"level":"error"');
  // As a word, since the ID of a run can have these letters.
  expect(server.output()).not.toMatch(/\bada\b/);
});

it("a run that is asked to be cancelled while it is queued never begins, and the next one does", async () => {
  const { database, desk, server, start, ask, resolution } = await queued();
  const id = await start();
  await ask(id);
  // The host decides before it lets any run begin.
  expect(await resolution(id)).toBe("confirmed");
  await server.ask("ready");
  await expect(hostedOutput(server, await start())).resolves.toEqual({ second: "answered" });
  expect(await outline(database, id)).toEqual([]);
  expect(await facts(database, id)).toEqual(cancelled);
  expect(calls(desk)).toEqual(["first", "second"]);
});
