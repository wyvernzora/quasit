import type * as Package from "@quasit/connections";

/** How many connections the server has built with its secrets, and how many of them it has closed. */
export const connections = { built: 0, closed: 0 };

/** What a fixture adds to a settings document for one connection that nothing calls. */
export const idle = { api: { driver: "http", baseUrl: "http://127.0.0.1:9" } };

/**
 * The package with each connection the server builds counted, and each close of it. The shape check builds with
 * secrets that hold every name, which no test sets this name in, so what it builds is not counted.
 */
export function spied(actual: typeof Package): typeof Package {
  return {
    ...actual,
    connectionsOf(value, secrets, drivers, base) {
      const built = actual.connectionsOf(value, secrets, drivers, base);
      if (typeof secrets("quasit-spy-unset") !== "string") {
        return built;
      }
      connections.built++;
      return {
        ...built,
        close() {
          connections.closed++;
          return built.close();
        },
      };
    },
  };
}
