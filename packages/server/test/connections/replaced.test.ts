import { setImmediate } from "node:timers/promises";

import { expect, it } from "vitest";

import { builtConnections } from "../../dist/connections/replaced.js";
import type { Slot } from "../../dist/connections/slot.js";

it("tells only the caller of a close that failed, also when what it closed is replaced later", async () => {
  const connections = { sources: [], close: () => Promise.reject(new Error("The driver cannot close")) };
  const slots = new Map<string, Slot>([
    ["orders", { entry: {}, identity: "one", built: { connections, users: 0, kept: true }, read: new Map() }],
  ]);
  const built = builtConnections();
  built.replace(new Map(), slots);
  await expect(built.close()).rejects.toThrow("cannot close");
  // The run of the tests fails for a rejection that nobody hears of.
  built.replace(slots, new Map());
  await setImmediate();
});
