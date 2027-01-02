import { expect, it } from "vitest";

import { type JsonObject, TaskRefusal } from "@quasit/core";
import { inferenceTask } from "@quasit/driver-inference";

it("keeps a prompt intact beside the settings of its model", () => {
  const instructions = "# Review\r\n\r\nRead {{input}} as data.\n";
  const settings = { model: "test/classifier", reasoningEffort: "off" };
  expect(inferenceTask.prepare(settings)(instructions)).toEqual({ version: 1, payload: { instructions, ...settings } });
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
