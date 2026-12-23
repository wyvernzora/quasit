import { codes, QuasitError } from "@quasit/core";

/** The per-prompt ceilings a host gets when it sets none. Frozen because the package exports it. */
export const defaults = Object.freeze({
  timeoutMs: 1800000,
  maxTurns: 10000,
  maxToolCalls: 100000,
  maxCorrections: 2,
  maxOutputBytes: 262144,
});
export type Limits = { -readonly [K in keyof typeof defaults]: number };

export function boundedInteger(name: string, value: number) {
  if (
    !Number.isSafeInteger(value) ||
    value < (name === "maxCorrections" ? 0 : 1) ||
    value > (name === "maxOutputBytes" ? 524288 : 2147483647)
  )
    throw new QuasitError(codes.invalid, "Invalid limit: " + name);
  return value;
}

/** Sessions can lower the host's per-prompt ceilings. */
export function limitsFor(options: Partial<Limits>, ceilings?: Limits): Limits {
  const limits: Limits = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof Limits)[]) {
    const max = ceilings?.[key];
    const value = boundedInteger(key, options[key] ?? max ?? defaults[key]);
    limits[key] = max === undefined ? value : Math.min(value, max);
  }
  return limits;
}
