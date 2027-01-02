import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { admitRun } from "../../../src/durable/admission/admit.js";
import { admittedCatalog, digestOf } from "../../../src/durable/admission/catalog.js";
import { admissionHost, graph, only, reachable, pinsOf, withRevisions } from "../../support/admission.js";
import { catalogOf } from "../../support/task-files.js";

const request = { task: "jobs/root", input: {} };

withRevisions("the catalog of an admitted run", stored => {
  it("holds the tasks as they were admitted", async () => {
    const before = await catalogOf(graph).snapshot();
    const envelope = await admitRun(admissionHost(catalogOf(graph), stored().store), request);
    const snapshot = await (await admittedCatalog(stored().store, envelope)).snapshot();
    expect(snapshot).toStrictEqual({ tasks: only(before, reachable) });
  });

  it("is refused if a revision is not stored, which another run's does not depend on", async () => {
    const catalog = catalogOf(graph);
    const envelope = await admitRun(admissionHost(catalog, stored().store), request);
    const other = await admitRun(admissionHost(catalog, stored().store), { ...request, task: "jobs/other" });
    const step = pinsOf(await catalog.snapshot(), ["jobs/step"])[0]?.revision ?? "";
    await stored().delete(step);
    await expect(admittedCatalog(stored().store, envelope)).rejects.toMatchObject({
      name: "QuasitError",
      code: codes.internal,
      message: "The admitted revision is not stored: " + step,
    });
    const { tasks } = await (await admittedCatalog(stored().store, other)).snapshot();
    expect([...tasks.keys()].sort()).toEqual(["jobs/deep", "jobs/other"]);
  });

  /** Admit a run and answer its envelope with what it says of some of its tasks. */
  async function admittedOver(names: readonly string[]) {
    const catalog = catalogOf(graph);
    const admit = () => admitRun(admissionHost(catalog, stored().store), request);
    const pins = pinsOf(await catalog.snapshot(), names);
    return { envelope: await admit(), admit, revisions: pins.map(({ revision }) => revision) };
  }

  const refused = (message: string) => ({ name: "QuasitError", code: codes.internal, message });
  const changed = (revision = "") => refused("The stored text is not the admitted one: " + revision);
  const otherSource = "task = replace(task, 'says', 'said') WHERE revision = $1";

  it.each([
    ["jobs/step", "another source", otherSource],
    ["jobs/step", "no JSON in it", "task = 'sentinel' WHERE revision = $1"],
  ])("is refused if %s is stored with %s", async (name, _, change) => {
    const { envelope, revisions } = await admittedOver([name]);
    await stored().change(change, ...revisions);
    await expect(admittedCatalog(stored().store, envelope)).rejects.toMatchObject(changed(revisions[0]));
  });

  it("is refused if another text was stored under the revision before the run was admitted", async () => {
    const { envelope, admit, revisions } = await admittedOver(["jobs/step"]);
    await stored().change(otherSource, ...revisions);
    const later = await admit();
    expect(later).toStrictEqual(envelope);
    await expect(admittedCatalog(stored().store, later)).rejects.toMatchObject(changed(revisions[0]));
  });

  it("is refused if an admitted text names another revision than its own", async () => {
    const text = JSON.stringify({ revision: "b" });
    const snapshot = { tasks: [{ revision: "a", digest: digestOf(text) }] };
    const store = { read: () => Promise.resolve([{ revision: "a", text }]) };
    const message = "An admitted task is of another revision";
    await expect(admittedCatalog(store, { snapshot })).rejects.toMatchObject(refused(message));
  });
});
