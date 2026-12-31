import { type TaskFormat, TaskRefusal } from "@quasit/core";

const efforts = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

const refuseOption = (option: "model" | "reasoningEffort", reason: string, expected: string) =>
  new TaskRefusal(`Expected ${expected} at /${option}`, { field: "options", reason, pointer: "/" + option });

/** A task.md prompt run by the model the manifest names. */
export const inferenceTask: TaskFormat = {
  file: "task.md",
  keys: ["model", "reasoningEffort"],
  prepare({ model, reasoningEffort }) {
    if (typeof model !== "string" || !model.trim()) {
      throw refuseOption("model", "model_missing", "nonempty text");
    }
    if (!/^[^/\s]+\/[^/\s]+(?:\/[^/\s]+)*$/.test(model)) {
      throw refuseOption("model", "model_malformed", "provider/model");
    }
    if (reasoningEffort !== undefined && (typeof reasoningEffort !== "string" || !efforts.includes(reasoningEffort))) {
      throw refuseOption("reasoningEffort", "reasoning_effort_unknown", "one of " + efforts.join(", "));
    }
    return source => {
      // The driver opens no artifact with blank instructions.
      if (!source.trim()) {
        throw new TaskRefusal("Expected nonempty text in task.md", { field: "source", reason: "source_blank" });
      }
      return { version: 1, payload: { instructions: source, model, ...(reasoningEffort && { reasoningEffort }) } };
    };
  },
};
