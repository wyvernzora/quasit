import type { JsonObject } from "./contract.js";

interface Counts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  /** Breakdowns overlap the primary counts. */
  cacheWrite1h?: number;
  reasoning?: number;
  imageOutput?: number;
}

/** A missing count means unknown. A partial report includes only observed counts. */
export type TokenUsage = (Counts & { complete: true }) | (Partial<Counts> & { complete: false });

export type Result = ({ type: "text"; text: string } | { type: "structured"; output: JsonObject }) & {
  usage?: TokenUsage;
};

/** Progress events are provisional, including text preceding a structured submission. */
export type Update =
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; status: "started" | "finished" | "failed" }
  | { type: "usage"; input: number; output: number }
  | { type: "retry"; reason: "validation" | "missing" | "batch" | "provider" | "compaction" };
