import type { LimitKey, Limits } from "../../manifest/limits.js";

import { readTime, timeText } from "./time.js";

function readWhole(text: string) {
  const amount = /^\s*\d+\s*$/.test(text) ? Number(text) : NaN;
  return Number.isSafeInteger(amount) ? amount : undefined;
}

const timeout = {
  ...{ key: "timeoutMs" as const, label: "Timeout per run", isKey: false, help: "For example 30s or 2m" },
  ...{ textOf: timeText, read: readTime, wrong: "Enter a time such as 30s or 2m." },
};

const countOf = (key: LimitKey) => ({
  ...{ key, label: key, isKey: true, help: undefined },
  ...{ textOf: (amount: number) => String(amount), read: readWhole, wrong: "Enter a whole number." },
});

/** The timeout's field, which a file always gets, then one for each other limit it has and each in `kept`, which come first. */
export const limitFields = (limits: Limits, kept: readonly LimitKey[]) =>
  [...new Set<LimitKey>(["timeoutMs", ...kept, ...limits.keys()])].map(key =>
    key === "timeoutMs" ? timeout : countOf(key),
  );

/** A field of the Limits panel: how it names its limit, by its key or not, shows its number and reads what is typed. */
export type LimitField = ReturnType<typeof limitFields>[number];
