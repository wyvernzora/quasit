import { expect, it, vi } from "vitest";

import { databaseNow } from "../../../dist/store/saved/operations/live.js";
import { decisions } from "../../support/durable/decisions.js";
import { another, isFree, keptOut, killPoints, segmentsOf, waiting } from "../../support/saved/occupying.js";
import { launched } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const once = ["queued 0", "running 0"];

withPostgres("a run whose process was killed", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each([
    { point: "before it is entered", phases: once, waits: "queued 0" },
    { point: "after it is entered", phases: [...once, "queued 1", "running 1"], waits: "queued 1" },
    { point: "after its end is stored", phases: once, waits: undefined },
  ] as const)("is carried out once, and keeps its automation until then, when that was $point", async given => {
    const { workspace, runId } = await waiting(url(), opening);
    await killPoints[given.point](workspace, runId);
    expect(await another(workspace)).toBe("busy");

    const first = await launched(workspace);
    const segments = await segmentsOf(workspace, runId);
    await first.runs.close(0);
    const { output, runs } = await launched(workspace);
    expect(await segmentsOf(workspace, runId)).toEqual(segments);
    const hasEnded = given.point === "after its end is stored";
    expect(segments.at(-1)?.endAt === null).toBe(!hasEnded);
    expect(await another(workspace)).toBe(hasEnded ? "admitted" : "busy");

    const dueAt = await databaseNow(workspace.pool);
    runs.ready();
    await expect(output(runId)).resolves.toMatchObject({ sent: {} });
    await isFree(workspace);
    expect(await keptOut(workspace, dueAt)).toBe(given.waits);
    const ran = await segmentsOf(workspace, runId);
    expect(ran.map(({ phase, generation }) => `${phase} ${String(generation)}`)).toEqual(given.phases);
    expect(workspace.server.calls).toHaveLength(1);
  });
});
