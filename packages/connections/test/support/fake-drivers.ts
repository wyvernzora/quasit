import type { ConnectionDriver } from "@quasit/connections";
import type { HostTool } from "@quasit/core";

const schema = { type: "object" };

/** The names of the echo connections closed so far, in order. */
export const closed: string[] = [];

// A driver the loader has never heard of: it publishes one echo tool per name the entry lists.
export const echoDriver: ConnectionDriver = (name, entry, secrets, path) => {
  const prefix = secrets("echo-prefix");
  const listed = Array.isArray(entry.tools) ? entry.tools.filter(tool => typeof tool === "string") : [];
  const tools = listed.map((tool): HostTool => ({
    contract: { name: name + "/" + tool, description: path, input: schema, output: schema },
    driver: "echo",
    execute: input => Promise.resolve({ input, prefix: typeof prefix === "string" ? "" : prefix.value }),
  }));
  return {
    source: { name, list: () => Promise.resolve(tools) },
    close: () => {
      closed.push(name);
      return Promise.resolve();
    },
  };
};

/** A second made-up driver, for cases that need two registered names. It publishes nothing. */
export const quietDriver: ConnectionDriver = name => ({
  source: { name, list: () => Promise.resolve([]) },
  close: () => Promise.resolve(),
});
