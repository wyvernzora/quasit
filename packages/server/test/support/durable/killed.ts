import { expect } from "vitest";

import type { TaskLimits, TestPlan } from "@quasit/core";

import { asAdmin } from "../store/admin.ts";
import { repository } from "../ref-workspace.js";

import type { Cut } from "./cutting.ts";
import {
  admitted,
  type Desk,
  deskOf,
  hostedClose,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  type HostedProcess,
  outline,
  patience,
  recordedStep,
  scriptOf,
  startRun,
  statusOf,
} from "./hosted.ts";
import { interruptions } from "./recorded.ts";

/** All that the database holds of the run's steps. */
export const storedRows = async (database: string, id: string) =>
  (await asAdmin("SELECT * FROM dbos.operation_outputs WHERE workflow_uuid = $1 ORDER BY function_id", database, [id]))
    .rows as object[];

/** All that the database holds of the marks of the run as interrupted, each of which has to have a whole time. */
export async function storedMarks(database: string, id: string) {
  const { rows } = await asAdmin("SELECT * FROM quasit_run_interruption WHERE run_id = $1", database, [id]);
  for (const { detected_at: detectedAt } of rows as { detected_at: unknown }[]) {
    expect(detectedAt).toSatisfy(Number.isSafeInteger);
  }
  return rows as object[];
}

/** The host has read no stored task, asked no source, begun no step and started no sandbox. */
export async function expectNothingDone(server: HostedProcess) {
  expect(await server.ask("asked")).toMatchObject({ tasks: 0, begun: 0 });
  expect(await server.ask("leases")).toEqual({ acquired: 0, released: 0 });
  expect(await server.ask("sandboxes")).toBe(0);
}

/** A run that a host can carry out at any time. */
const healthy = scriptOf("jobs/root", "await tools.neighbour({});\nreturn { well: true };", {
  neighbour: "desk/neighbour",
});

type Files = Record<string, string>;

/**
 * A host whose runs stop at their cuts until it is killed. The desk, which answers with these texts, and the database
 * outlive it.
 */
export async function hostToKill(answers: Record<string, string> = {}) {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ ...answers, neighbour: "well" });
  const { connections } = desk;
  const host = await hostedProcess(database, { connections, isHindered: true });
  const ids: string[] = [];
  const admit = async (files: Files, limits: Partial<TaskLimits> = {}, test?: TestPlan) =>
    admitted(stored, await repository(files), { connections, limits, ...(test && { test }) });
  return {
    database,
    desk,
    /** Start a run that stops at the cut, and answer its ID. */
    start: async (files: Files, cut: Cut, limits?: Partial<TaskLimits>, test?: TestPlan) => {
      const run = await admit(files, limits, test);
      await host.ask("cut", run.id, cut);
      await startRun(host, run);
      ids.push(run.id);
      return run.id;
    },
    /** Resolves once the run has saved exactly these steps. */
    saved: (id: string, steps: readonly string[]) => expect.poll(() => outline(database, id), patience).toEqual(steps),
    /** Resolves once the run has stopped at this step. */
    stopped: (id: string, step: string) => expect.poll(() => host.ask("reached", id), patience).toBe(step),
    skipTime: () => host.ask("skipTime"),
    /** Kill the host with all its runs under way. */
    kill: async () => {
      for (const id of ids) {
        expect(await statusOf(database, id)).toBe("PENDING");
      }
      await host.kill();
    },
    /** What the next host makes of the runs, which it all ends without doing anything. */
    decisions: async () => {
      const decided = await decisionsOn({ database, desk }, ids);
      await expectHealthy(decided.next, await admit(healthy), desk);
      return decided;
    },
    admit,
  };
}

const rowsOf = (database: string, ids: readonly string[]) => Promise.all(ids.map(id => storedRows(database, id)));

/** Let a new host take the runs up, for which it does nothing, and change none of their steps. */
async function decisionsOn({ database, desk }: { database: string; desk: Desk }, ids: readonly string[]) {
  const kept = { rows: await rowsOf(database, ids), entries: [...desk.entries] };
  const next = await hostedProcess(database, { connections: desk.connections });
  const ends = await Promise.all(ids.map(id => decisionOf(next, database, id)));
  await expectNothingDone(next);
  expect(desk.entries).toEqual(kept.entries);
  expect(await rowsOf(database, ids)).toEqual(kept.rows);
  return { next, ends };
}

/** The host carries out a new run, for which it counts all that it did for none of the others. */
async function expectHealthy(server: HostedProcess, run: Awaited<ReturnType<typeof admitted>>, desk: Desk) {
  const before = desk.entries.length;
  await startRun(server, run);
  expect(await hostedOutput(server, run.id)).toEqual({ well: true });
  expect(desk.entries.slice(before)).toEqual(["list", "list", "neighbour"]);
  expect(await server.ask("asked")).toMatchObject({ tasks: 1 });
  expect(await server.ask("sandboxes")).toBe(1);
}

/** How the run ended, and its marks. One that succeeded has what the end of its root says, sealed anew. */
async function decisionOf(server: HostedProcess, database: string, id: string) {
  const end = await endOf(server, database, id);
  await storedMarks(database, id);
  return { status: await statusOf(database, id), ...end, marks: await interruptions(database, id) };
}

async function endOf(server: HostedProcess, database: string, id: string) {
  const ended = await hostedClose(server, id).catch((error: unknown) => (error as Error).message);
  if (typeof ended === "string") {
    return { error: ended };
  }
  const { sealed, close } = ended;
  const last = (await outline(database, id)).length - 1;
  expect(close).toEqual(await recordedStep(database, id, last, { kind: "close", path: "0" }));
  const rows = (await storedRows(database, id)) as { output: string }[];
  expect(rows.map(({ output }) => (JSON.parse(output) as { json: unknown }).json)).not.toContain(sealed);
  return { output: close.status === "succeeded" ? close.output : undefined };
}

type Mark = Record<"reason" | "path", string> & Record<"position" | "count", number>;

/** The decision on a run that was marked with this. */
export const interrupted = (mark: Mark) => ({ status: "ERROR", error: "SafeFailure: run_interrupted", marks: [mark] });

/** The decision on a run that ends as its saved steps say, or by a refusal of these. */
export const failed = (code: string) => ({ status: "ERROR", error: `SafeFailure: ${code}`, marks: [] });

export const succeeded = (output: object) => ({ status: "SUCCESS", output, marks: [] });
