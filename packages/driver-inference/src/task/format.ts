import type { TaskFormat } from "@quasit/core";

const efforts = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** A task.md prompt run by the model the manifest names. */
export const inferenceTask: TaskFormat = {
  file: "task.md",
  keys: ["model", "reasoningEffort"],
  prepare({ model, reasoningEffort }) {
    if (typeof model !== "string" || !model.trim()) {
      throw new Error("Expected nonempty text at /model");
    }
    if (!/^[^/\s]+\/[^/\s]+(?:\/[^/\s]+)*$/.test(model)) {
      throw new Error("Expected provider/model at /model");
    }
    if (reasoningEffort !== undefined && (typeof reasoningEffort !== "string" || !efforts.includes(reasoningEffort))) {
      throw new Error("Expected one of " + efforts.join(", ") + " at /reasoningEffort");
    }
    return source => ({
      version: 1,
      payload: { instructions: source, model, ...(reasoningEffort && { reasoningEffort }) },
    });
  },
};
