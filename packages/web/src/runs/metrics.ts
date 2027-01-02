import type { Period } from "./query.js";

const words: Record<Period, { readonly words: string; readonly per: string }> = {
  "1h": { words: "the last hour", per: "5 minutes" },
  "24h": { words: "the last 24 hours", per: "hour" },
  "7d": { words: "the last 7 days", per: "day" },
  "30d": { words: "the last 30 days", per: "day" },
};

/** The words of a period, and of what one bar of it stands for. */
export const periodWords = (id: Period) => words[id];

/** A count with thousands separated by commas. */
export const count = (value: number) => value.toLocaleString("en-US");
