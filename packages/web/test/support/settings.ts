import type { Settings } from "@quasit/api";

/** A whole settings document that holds `held` and nothing else. */
export const settingsOf = (held: Partial<Settings> = {}): Settings => ({
  workflows: [],
  connections: {},
  server: {},
  ...held,
});
