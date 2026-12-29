import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { admitting, calling, withRevisions } from "../../support/admission.js";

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
    expect(await stored().rows()).toEqual(snapshot.tasks.toSorted());
  });
});
