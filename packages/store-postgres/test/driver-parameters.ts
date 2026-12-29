import { Client } from "pg";
import { onTestFinished, vi } from "vitest";

/** Where and as whom the driver would connect, for the Client or Pool configuration given. */
export function driverParameters(config: ConstructorParameters<typeof Client>[0]) {
  const { host, port, user, database } = new Client(config);
  return { host, port, user, database };
}

/** Set the variables until the test finishes. */
export function setVariables(variables: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(variables)) {
    vi.stubEnv(name, value);
  }
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
}

/** Every variable that could send the driver elsewhere. */
export const otherServer = {
  PGHOST: "elsewhere.example",
  PGPORT: "7000",
  PGUSER: "intruder",
  PGDATABASE: "production",
};
