import { expect, it } from "vitest";

import { parseOverlay } from "@quasit/catalog";
import { codes } from "@quasit/core";
import { taskFormats } from "@quasit/server";

import { admitting, admittingChanged, calling, revisionsOf, withRevisions } from "../../support/admission.js";
import { toolOf } from "../../support/durable/graph.js";
import { inference } from "../../support/server-workspace.js";

const writers = ["lease/claim", "lease/release", "kv/set", "kv/delete"];

/** What a test run is refused with for a binding of this task. */
const refusalOf = (task: string, target: string, fault: string) => ({
  name: "QuasitError",
  code: codes.invalid,
  message: `Task ${task} uses ${target}, which a durable test run cannot: ${fault}`,
});

const unknown = "no task and no tool has that name";
const twofold = "both a task and a tool have that name";
/** What a plan can say of a target, none of which counts. */
const plansFor = (target: string) => [{}, { live: [target] }, { answers: { [target]: [{ output: {} }] } }];

withRevisions("a test run that reaches a tool that writes", stored => {
  it("is admitted for a private state, whatever its plan says of the tool", async () => {
    const files = { ...calling("jobs/root", "root", ["jobs/step"]), ...calling("jobs/step", "step", writers) };
    for (const test of plansFor("kv/set")) {
      const { terms } = await admitting(files, stored().store, { test });
      expect(terms.state).toBe("private");
      expect(terms.hosts.map(({ contract }) => contract.name)).toEqual(writers);
    }
    const { terms } = await admitting(files, stored().store);
    expect(terms.state).toBe("server");
  });

  it("is admitted for a private state also when only an overlay makes a task use it", async () => {
    const files = { ...calling("jobs/root", "root", ["jobs/step"]), ...calling("jobs/step", "step") };
    const overlay = parseOverlay(calling("jobs/step", "step", ["kv/set"]), taskFormats);
    const { terms } = await admitting(files, stored().store, { test: { live: ["kv/set"] }, overlay });
    expect([terms.state, terms.hosts.map(({ contract }) => contract.name)]).toEqual(["private", ["kv/set"]]);
  });

  it("is refused for a registered one that has no private state", async () => {
    const own = { tools: [toolOf("own/write")], registered: new Map([["own/write", "change"]] as const) };
    const files = calling("jobs/root", "root", ["own/write"]);
    for (const test of plansFor("own/write")) {
      const admission = admitting(files, stored().store, { test }, own);
      await expect(admission).rejects.toMatchObject(
        refusalOf("jobs/root", "own/write", "that tool has no private state"),
      );
    }
    expect(await stored().rows()).toEqual([]);
    await expect(admitting(files, stored().store, {}, own)).resolves.toBeDefined();
  });
});

withRevisions("a test run that binds a name which is not exactly one thing", stored => {
  const files = (target: string) => ({
    ...calling("jobs/root", "root", ["jobs/step"]),
    ...calling("jobs/step", "step", ["kv/get", target]),
  });

  it.each(["kv/gett", "lease/renew", "nothing"])("is refused for %s, whatever its plan says", async target => {
    for (const test of plansFor(target)) {
      const admission = admitting(files(target), stored().store, { test });
      await expect(admission).rejects.toMatchObject(refusalOf("jobs/step", target, unknown));
    }
    expect(await stored().rows()).toEqual([]);
    await expect(admitting(files(target), stored().store)).resolves.toBeDefined();
  });

  it("is refused for a tool that the server lacks", async () => {
    const own = { tools: [toolOf("kv/get")] };
    const admission = admitting(files("lease/claim"), stored().store, { test: {} }, own);
    await expect(admission).rejects.toMatchObject(refusalOf("jobs/step", "lease/claim", unknown));
  });

  it("is refused for a task that is named like a tool, of which no other run knows either", async () => {
    const both = { ...files("kv/set"), ...calling("kv/set", "a task") };
    for (const test of plansFor("kv/set")) {
      const admission = admitting(both, stored().store, { test });
      await expect(admission).rejects.toMatchObject(refusalOf("jobs/step", "kv/set", twofold));
    }
    // Without the tool it is a task like any other.
    const { terms } = await admitting(both, stored().store, { test: {} }, { tools: [toolOf("kv/get")] });
    expect(terms.grants.at(-1)).toMatchObject({ target: "kv/set", allowed: true });
  });

  it("is admitted for a tool of a source that has no connection, which its plan can answer", async () => {
    const { terms } = await admitting(files("desk/read"), stored().store, { test: {} });
    expect(terms.sources).toEqual([{ name: "desk", identity: null }]);
  });
});

withRevisions("a run that is no test", stored => {
  it("is admitted with the tools that write, each with what the policy answered", async () => {
    const files = calling("jobs/root", "root", writers);
    const { terms } = await admitting(files, stored().store);
    expect(terms.hosts.map(({ contract }) => contract.name)).toEqual(writers);
    // The bindings of the two of the key-value store pin no namespace.
    expect(terms.grants.map(({ allowed }) => allowed)).toEqual([true, true, false, false]);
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

withRevisions("a run that reaches a task which asks a model", stored => {
  const asking = (model: string) => ({
    "tasks/jobs/model/task.yaml": inference(model),
    "tasks/jobs/model/task.md": "Say hello.\n",
  });
  const refusal = {
    name: "QuasitError",
    code: codes.invalid,
    message:
      "Task jobs/model asks a model of Amazon Bedrock, whose client sends by itself. " +
      "A durable run could not check or charge its requests",
  };
  const model = asking("amazon-bedrock/amazon.nova-lite-v1:0");

  it("is refused when it starts with that task and its model is of Amazon Bedrock", async () => {
    await expect(admitting(model, stored().store, { task: "jobs/model" })).rejects.toMatchObject(refusal);
    expect(await stored().rows()).toEqual([]);
    await expect(admitting(asking("faux/faux-1"), stored().store, { task: "jobs/model" })).resolves.toBeDefined();
  });

  it("is refused when a task two levels down is one", async () => {
    const files = { ...calling("jobs/root", "root", ["jobs/step"]), ...calling("jobs/step", "step", ["jobs/model"]) };
    await expect(admitting({ ...files, ...model }, stored().store)).rejects.toMatchObject(refusal);
    expect(await stored().rows()).toEqual([]);
  });

  it("is refused for a driver that durable runs do not have", async () => {
    const admission = admittingChanged(task => {
      const driver = task.manifest.name === "jobs/step" ? "python" : task.manifest.driver;
      return { ...task, manifest: { ...task.manifest, driver } };
    }, stored().store);
    const message = "Task jobs/step runs on the driver python. A durable run has only typescript and inference";
    await expect(admission).rejects.toMatchObject({ ...refusal, message });
    expect(await stored().rows()).toEqual([]);
  });

  it("is admitted when it does not reach that task", async () => {
    const { snapshot } = await admitting({ ...calling("jobs/root", "root"), ...model }, stored().store);
    expect(await stored().rows()).toEqual(revisionsOf(snapshot.tasks));
  });
});
