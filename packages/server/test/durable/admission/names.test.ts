import { expect, it } from "vitest";

import { codes, type TaskManifest, type TaskRevision } from "@quasit/core";

import { admitting, admittingChanged, calling, withRevisions } from "../../support/admission.js";
import { owning, toolOf } from "../../support/durable/graph.js";

const room = 50_000;
/** The bytes of a path at this level: `0`, then a slash and a number of up to 16 digits for each level. */
const pathBytes = (level: number) => 1 + 17 * level;
/** A tool's name of as many bytes as a record has left for it at this level, and `more`. */
const toolAt = (level: number, more = 0) => "a/" + "b".repeat(room - pathBytes(level) - 2 + more);

const refusalOf = (target: string, caller = "") => ({
  name: "QuasitError",
  code: codes.invalid,
  message:
    `The path and the names of a call to ${target.slice(0, 100)}…${caller && ` by ${caller}`} take 50001 bytes, ` +
    "and a durable run's records have room for 50000",
});

/** A chain of three tasks, the last of which calls `tool`. */
const chain = (tool: string) => ({
  ...calling("jobs/root", "root", ["jobs/step"]),
  ...calling("jobs/step", "step", ["jobs/deep"]),
  ...calling("jobs/deep", "deep", [tool]),
});

withRevisions("a run whose names are too long for a record", stored => {
  it("is refused from one byte over the room on", async () => {
    const tool = toolAt(1, 1);
    const admission = admitting(calling("jobs/root", "root", [tool]), stored().store);
    await expect(admission).rejects.toMatchObject(refusalOf(tool, "jobs/root"));
    expect(await stored().rows()).toEqual([]);
    const { snapshot } = await admitting(calling("jobs/root", "root", [toolAt(1)]), stored().store);
    expect(snapshot.tasks).toHaveLength(1);
  });

  it("counts the driver of a tool of the host's own", async () => {
    const driver = "\u0000é";
    const driverBytes = 8;
    const files = (more: number) => calling("jobs/root", "root", [toolAt(1, more - driverBytes)]);
    const own = (more: number) => owning(toolOf(toolAt(1, more - driverBytes), { driver }));
    const refused = admitting(files(1), stored().store, {}, own(1));
    await expect(refused).rejects.toMatchObject(refusalOf(toolAt(1), "jobs/root"));
    expect(await stored().rows()).toEqual([]);
    const { terms } = await admitting(files(0), stored().store, {}, own(0));
    expect(terms.hosts.map(tool => tool.driver)).toEqual([driver]);
  });

  it("is judged by the deepest call of a name", async () => {
    const tool = toolAt(3, 1);
    const files = { ...chain(tool), ...calling("jobs/root", "root", [tool, "jobs/step"]) };
    await expect(admitting(files, stored().store)).rejects.toMatchObject(refusalOf(tool, "jobs/root"));
    expect(await stored().rows()).toEqual([]);
    const { snapshot } = await admitting(chain(toolAt(3)), stored().store);
    expect(snapshot.tasks).toHaveLength(3);
  });

  it("is judged by the calls that maxDepth lets it make, and the refused ones one level below", async () => {
    const tool = toolAt(3, 1);
    const refused = admitting(chain(tool), stored().store, { limits: { maxDepth: 2 } });
    await expect(refused).rejects.toMatchObject(refusalOf(tool, "jobs/deep"));
    expect(await stored().rows()).toEqual([]);
    const { limits } = await admitting(chain(tool), stored().store, { limits: { maxDepth: 1 } });
    expect(limits.maxDepth).toBe(1);
  });

  it("is judged over a cycle of tasks as deep as the tasks could nest without one", async () => {
    const cycle = (tool: string) => ({
      ...calling("jobs/root", "root", ["jobs/ping"]),
      ...calling("jobs/ping", "ping", ["jobs/pong"]),
      ...calling("jobs/pong", "pong", ["jobs/ping", tool]),
    });
    const tool = toolAt(3, 1);
    await expect(admitting(cycle(tool), stored().store)).rejects.toMatchObject(refusalOf(tool, "jobs/pong"));
    expect(await stored().rows()).toEqual([]);
    const { snapshot } = await admitting(cycle(toolAt(3)), stored().store, { limits: { maxDepth: 100 } });
    expect(snapshot.tasks).toHaveLength(3);
  });

  it("counts the bytes of a name as a record escapes it, and a task's driver and revision", async () => {
    // Each NUL takes six bytes, the quote two and the letter two.
    const name = '"é' + "\u0000".repeat(8000);
    const called = (pad: number) => name + "a".repeat(pad);
    const renaming = (pad: number) => (task: TaskRevision) => {
      const tools = task.manifest.tools?.map(tool => ({ ...tool, target: called(pad) }));
      const manifest: TaskManifest = tools ? { ...task.manifest, tools } : { ...task.manifest, name: called(pad) };
      return { ...task, manifest };
    };
    const others = pathBytes(1) + "typescript".length + 64 + 4 + 48_000;
    const refused = admittingChanged(renaming(room - others + 1), stored().store);
    await expect(refused).rejects.toMatchObject(refusalOf(name, "jobs/root"));
    expect(await stored().rows()).toEqual([]);
    const { snapshot } = await admittingChanged(renaming(room - others), stored().store);
    expect(snapshot.tasks).toHaveLength(2);
  });

  it("counts the names of the root, whose path is the shortest", async () => {
    const renaming = (length: number) => (task: TaskRevision) =>
      task.manifest.name === "jobs/step" ? { ...task, manifest: { ...task.manifest, name: "n".repeat(length) } } : task;
    const longest = room - pathBytes(0) - "typescript".length - 64;
    const refused = admittingChanged(renaming(longest + 1), stored().store, "n".repeat(longest + 1));
    await expect(refused).rejects.toMatchObject(refusalOf("n".repeat(100)));
    expect(await stored().rows()).toEqual([]);
    const { snapshot } = await admittingChanged(renaming(longest), stored().store, "n".repeat(longest));
    expect(snapshot.tasks).toHaveLength(1);
  });
});
