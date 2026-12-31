import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { admitting, admittingChanged, calling, revisionsOf, withRevisions } from "../../support/admission.js";
import { toolOf } from "../../support/durable/graph.js";
import { inference } from "../../support/server-workspace.js";

const refusalOf = (task: string, writer: string) => ({
  name: "QuasitError",
  code: codes.invalid,
  message: `Task ${task} uses ${writer}. A durable run cannot use a tool that writes`,
});

withRevisions("a run that reaches a tool that writes", stored => {
  it.each(["lease/claim", "lease/release", "kv/set", "kv/delete"])("is refused for %s", async writer => {
    const admission = admitting(calling("jobs/root", "root", ["kv/get", writer]), stored().store);
    await expect(admission).rejects.toMatchObject(refusalOf("jobs/root", writer));
    expect(await stored().rows()).toEqual([]);
  });

  it("is refused for one that a task two levels down uses", async () => {
    const files = {
      ...calling("jobs/root", "root", ["jobs/step"]),
      ...calling("jobs/step", "step", ["jobs/deep"]),
      ...calling("jobs/deep", "deep", ["kv/set"]),
    };
    await expect(admitting(files, stored().store)).rejects.toMatchObject(refusalOf("jobs/deep", "kv/set"));
    expect(await stored().rows()).toEqual([]);
  });

  it("is refused also as a test run whose plan answers the call", async () => {
    const test = { answers: { "kv/set": [{ output: {} }] } };
    const admission = admitting(calling("jobs/root", "root", ["kv/set"]), stored().store, { test });
    await expect(admission).rejects.toMatchObject(refusalOf("jobs/root", "kv/set"));
    expect(await stored().rows()).toEqual([]);
  });

  it("is refused as a test run whose plan answers a task below which one is used", async () => {
    const files = {
      ...calling("jobs/root", "root", ["jobs/step"]),
      ...calling("jobs/step", "step", ["jobs/deep"]),
      ...calling("jobs/deep", "deep", ["lease/claim"]),
    };
    const test = { answers: { "jobs/step": [{ output: {} }], "jobs/deep": [{ output: {} }] } };
    const admission = admitting(files, stored().store, { test });
    await expect(admission).rejects.toMatchObject(refusalOf("jobs/deep", "lease/claim"));
    expect(await stored().rows()).toEqual([]);
  });

  it("is admitted when the tools only read, or when only a task that it does not reach writes", async () => {
    const files = {
      ...calling("jobs/root", "root", ["kv/get", "kv/list"]),
      ...calling("jobs/other", "other", ["kv/set"]),
    };
    const { snapshot } = await admitting(files, stored().store);
    expect(snapshot.tasks).toHaveLength(1);
  });

  it("takes a task named like such a tool for a task, and follows its tools", async () => {
    const root = calling("jobs/root", "root", ["kv/set"]);
    const writing = { ...root, ...calling("kv/set", "set", ["lease/claim"]) };
    await expect(admitting(writing, stored().store)).rejects.toMatchObject(refusalOf("kv/set", "lease/claim"));
    expect(await stored().rows()).toEqual([]);
    const reading = { ...root, ...calling("kv/set", "set", ["jobs/deep"]), ...calling("jobs/deep", "deep") };
    const { snapshot } = await admitting(reading, stored().store);
    expect(snapshot.tasks).toHaveLength(3);
    expect(await stored().rows()).toEqual(revisionsOf(snapshot.tasks));
  });
});

withRevisions("a run that reaches a tool of the server's own that is not registered", stored => {
  const refusal = {
    ...{ name: "QuasitError", code: codes.invalid },
    message: "Task jobs/step uses own/made. A durable run cannot use a tool that is not registered",
  };
  const own = { tools: [toolOf("own/made", { readOnly: true }), toolOf("own/other")] };
  const files = { ...calling("jobs/root", "root", ["jobs/step"]), ...calling("jobs/step", "step", ["own/made"]) };

  it("is refused, whatever the tool or a test plan says", async () => {
    await expect(admitting(files, stored().store, {}, own)).rejects.toMatchObject(refusal);
    const test = { answers: { "own/made": [{ output: {} }] } };
    await expect(admitting(files, stored().store, { test }, own)).rejects.toMatchObject(refusal);
    expect(await stored().rows()).toEqual([]);
  });

  it("is admitted when it does not reach the tool", async () => {
    await expect(admitting(calling("jobs/root", "root"), stored().store, {}, own)).resolves.toBeDefined();
  });
});

withRevisions("a run that reaches a task of another driver", stored => {
  const model = { "tasks/jobs/model/task.yaml": inference("faux/faux-1"), "tasks/jobs/model/task.md": "Say hello.\n" };
  const refusal = {
    name: "QuasitError",
    code: codes.invalid,
    message: "Task jobs/model runs on the driver inference. A durable run has only typescript",
  };

  it("is refused when it starts with that task", async () => {
    await expect(admitting(model, stored().store, { task: "jobs/model" })).rejects.toMatchObject(refusal);
    expect(await stored().rows()).toEqual([]);
  });

  it("is refused when a task two levels down is one", async () => {
    const files = { ...calling("jobs/root", "root", ["jobs/step"]), ...calling("jobs/step", "step", ["jobs/model"]) };
    await expect(admitting({ ...files, ...model }, stored().store)).rejects.toMatchObject(refusal);
    expect(await stored().rows()).toEqual([]);
  });

  it("is refused for a driver that the workspace does not know either", async () => {
    const admission = admittingChanged(task => {
      const driver = task.manifest.name === "jobs/step" ? "python" : task.manifest.driver;
      return { ...task, manifest: { ...task.manifest, driver } };
    }, stored().store);
    const message = "Task jobs/step runs on the driver python. A durable run has only typescript";
    await expect(admission).rejects.toMatchObject({ ...refusal, message });
    expect(await stored().rows()).toEqual([]);
  });

  it("is admitted when it does not reach that task", async () => {
    const { snapshot } = await admitting({ ...calling("jobs/root", "root"), ...model }, stored().store);
    expect(await stored().rows()).toEqual(revisionsOf(snapshot.tasks));
  });
});
