import { describe, expect, it } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import { codes, type JsonObject, TaskRefusal } from "@quasit/core";
import { inferenceTask } from "@quasit/driver-inference";

import { formats, inference, metadata, workspace } from "./workspace.js";

describe("filesystemCatalog", () => {
  it("keeps reviewed Markdown intact and model settings in the inference payload", async () => {
    const { root, catalog, put } = await workspace();
    const instructions = "# Review\r\n\r\nRead {{input}} as data.\n";
    await put("a/task.yaml", inference + "reasoningEffort: off\n");
    await put("a/task.md", instructions);
    await put("a/b/task.yaml", inference);
    await put("a/b/task.md", "Second");
    const { tasks: first } = await catalog.snapshot();
    expect(first).toEqual((await filesystemCatalog(formats, root).snapshot()).tasks);
    expect(first.get("a")?.artifact).toEqual({
      version: 1,
      payload: { instructions, model: "test/classifier", reasoningEffort: "off" },
    });
    expect(first.get("a")?.manifest).not.toHaveProperty("model");
    expect(first.get("a/b")?.artifact.payload).toEqual({ instructions: "Second", model: "test/classifier" });
    await put("a/task.md", "Changed");
    expect((await catalog.snapshot()).tasks.get("a")?.revision).not.toBe(first.get("a")?.revision);
    expect(first.get("a")?.artifact.payload.instructions).toBe(instructions);
  });
});

it.each([
  ["missing model", metadata, /model/],
  ["bad reasoning effort", inference + "reasoningEffort: none", /reasoningEffort/],
] as const)("rejects %s with manifest context", async (_, source, problem) => {
  const { catalog, put } = await workspace();
  await put("support/x/task.yaml", source);
  await put("support/x/task.md", "Read");
  const result = catalog.snapshot();
  await expect(result).rejects.toMatchObject({ code: codes.invalid });
  await expect(result).rejects.toThrow("support/x/task.yaml");
  await expect(result).rejects.toThrow(problem);
});

it.each<[JsonObject, string, object]>([
  [{}, "Read", { field: "options", reason: "model_missing", pointer: "/model" }],
  [{ model: "model" }, "Read", { field: "options", reason: "model_malformed", pointer: "/model" }],
  [
    { model: "test/model", reasoningEffort: "most" },
    "Read",
    { field: "options", reason: "reasoning_effort_unknown", pointer: "/reasoningEffort" },
  ],
  [{ model: "test/model" }, " \n", { field: "source", reason: "source_blank" }],
])("a mistake in the settings or the prompt is a refusal of its field: %j %j", (options, source, problem) => {
  const prepare = () => inferenceTask.prepare(options)(source);
  expect(prepare).toThrow(TaskRefusal);
  expect(prepare).toThrow(expect.objectContaining({ problem }) as Error);
});
