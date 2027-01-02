import { expect, it } from "vitest";

import { type HostTool, ToolError } from "@quasit/core";

import type { RunSelectors } from "../../../src/durable/admission/selectors.js";
import type { GuardedInstallation } from "../../../src/durable/discovery/sending/drivers.js";
import { runConnections } from "../../../src/saved/host/connections.js";

const id = "0bb5cbd4-0d2c-4a50-8c39-8a8d0a1e3a77";

it("models and tasks are told what a connection was called where its driver tells its ID", async () => {
  const plain = { type: "object" };
  const contract = { name: `${id}/report`, description: `Reports to ${id}`, input: plain, output: plain };
  const execute = () => Promise.reject(new ToolError(`${id} took no report`));
  const tool: HostTool = { contract, driver: "mcp", execute };
  const lease = { sources: [{ name: id, list: () => Promise.resolve([tool]) }] };
  const binding = { name: "mail/report", allowed: true, target: { kind: "connection", id, tool: "report" } };
  const selectors = { tasks: [{ bindings: [binding] }] } as unknown as Pick<RunSelectors, "tasks">;
  const { holder } = runConnections({ lease: () => lease } as unknown as GuardedInstallation, selectors);
  const [listed] = (await holder.acquire().sources[0]?.list(new AbortController().signal)) ?? [];
  // The engine finds the tool by the name that it gave.
  expect(listed?.contract).toMatchObject({ name: `${id}/report`, description: "Reports to mail" });
  await expect(listed?.execute({}, {} as never)).rejects.toThrow(new ToolError("mail took no report"));
});
