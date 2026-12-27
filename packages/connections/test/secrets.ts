import type { SecretProblem, Secrets } from "@quasit/connections";

/** Secrets that hold the values given by name, and answer `problem` for every other name. */
export function secretsOf(
  values: Readonly<Record<string, string>>,
  problem: SecretProblem = "secret_missing",
): Secrets {
  const held = new Map(Object.entries(values));
  return name => {
    const value = held.get(name);
    return value === undefined ? problem : { value };
  };
}
