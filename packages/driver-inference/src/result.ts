import type { TokenUsage } from "@quasit/core";

import type { JsonObject } from "./contract.js";

export type { TokenUsage } from "@quasit/core";

export type Result = ({ type: "text"; text: string } | { type: "structured"; output: JsonObject }) & {
  usage?: TokenUsage;
};

/** Progress events are provisional, including text preceding a structured submission. */
export type Update =
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; status: "started" | "finished" | "failed" }
  | { type: "usage"; input: number; output: number }
  | { type: "retry"; reason: "validation" | "missing" | "batch" | "provider" | "compaction" };
