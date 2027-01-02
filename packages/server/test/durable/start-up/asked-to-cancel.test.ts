import { expect, it } from "vitest";

import { asking } from "../../support/durable/asking.ts";
import { change, facts } from "../../support/durable/cancelling.ts";
import { durableProcess } from "../../support/durable/child.ts";
import {
  admitted,
  deskOf,
  hostedDatabase,
  hostedOutput,
  outline,
  patience,
  scriptOf,
  startRun,
} from "../../support/durable/hosted.ts";
import { storedRun } from "../../support/durable/recorded.ts";

const files = scriptOf("jobs/root", "await tools.send({});\nreturn { letter: 'sent' };", { send: "desk/send" });

const cancelled = { status: "CANCELLED", owner: null, resolution: "confirmed", actor: "ada" };

it("runs without headroom stop holding the runs once each was asked to be cancelled, and do nothing more", async () => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ send: "sent" });
  const { connections } = desk;
  const { ask } = asking(database);
  const opened = async () => {
    const server = durableProcess();
    await server.ask("host", database, { connections });
    return server;
  };
  const first = await opened();
  const start = async (server: typeof first) => {
    const run = await admitted(stored, files, { connections });
    await startRun(server, run);
    return run.id;
  };
  const stuck = [await start(first), await start(first)] as const;
  for (const id of stuck) {
    await expect.poll(() => storedRun(database, id), patience).toMatchObject({ status: "PENDING" });
  }
  await first.ask("closeRuns", "0");
  for (const id of stuck) {
    await change(database, id, "recovery_attempts = 100");
  }
  for (const [asked, left] of [
    [stuck[0], stuck],
    [stuck[1], [stuck[1]]],
  ] as const) {
    // The host of these tests counts what the library does, so it cannot open held runs.
    const held = durableProcess();
    await held.ask("reopen", database);
    expect(await held.ask("state")).toEqual({ status: "held", reason: "no_headroom", runs: left });
    await ask(asked);
    await held.ask("closeRuns", "0");
    expect(await facts(database, asked)).toMatchObject({ status: "PENDING", resolution: null });
  }
  const next = await opened();
  expect(await next.ask("state")).toEqual({ status: "running" });
  await next.ask("ready");
  for (const id of stuck) {
    await expect.poll(() => facts(database, id), patience).toEqual(cancelled);
    expect(await outline(database, id)).toEqual([]);
  }
  expect(desk.entries).toEqual([]);
  await expect(hostedOutput(next, await start(next))).resolves.toEqual({ letter: "sent" });
});
