import { expect, it } from "vitest";

import type { HostTool } from "@quasit/core";

import type { RunSelectors } from "../../../src/durable/admission/selectors.js";
import type { GuardedInstallation } from "../../../src/durable/discovery/sending/drivers.js";
import { runConnections } from "../../../src/saved/host/connections.js";

it("a tool of a connection keeps its own name, also with the ID of the connection in it", async () => {
  const plain = { type: "object" };
  const contract = { name: "c1/report_c1", description: "", input: plain, output: plain };
  const tool: HostTool = { contract, driver: "mcp", execute: () => Promise.resolve({}) };
  const lease = { sources: [{ name: "c1", list: () => Promise.resolve([tool]) }] };
  const binding = { name: "mail/report_c1", allowed: true, target: { kind: "connection", id: "c1" } };
  const selectors = { tasks: [{ bindings: [binding] }] } as unknown as Pick<RunSelectors, "tasks">;
  const { holder } = runConnections({ lease: () => lease } as unknown as GuardedInstallation, selectors);
  const listed = await holder.acquire().sources[0]?.list(new AbortController().signal);
  expect(listed).toMatchObject([{ contract: { name: "mail/report_c1" } }]);
});
