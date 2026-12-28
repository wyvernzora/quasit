import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { checkCommand, typesMarker } from "@quasit/client";
import { declarationsMarker } from "@quasit/driver-typescript";

import { apiServer, call } from "../support/api-workspace.js";
import { echo } from "../support/server-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

test("the command prints the endpoint's answer without types or references, and --types writes the types", async () => {
  const { port, workspace } = await apiServer(echo);
  const answered = await call(port, "POST", "/check", "{}");
  const { types, ...rest } = answered.json as { ok: boolean; types: Record<string, string> };
  expect(rest.ok).toBe(true);
  const output = { log: vi.fn(), error: vi.fn() };
  const server = `http://127.0.0.1:${String(port)}`;
  expect(await checkCommand(["--server", server, "--types", workspace], output)).toBe(0);
  expect(output.log.mock.calls).toEqual([[JSON.stringify({ ...rest, references: undefined }, null, 2)]]);
  expect(Object.keys(types)).toEqual(["tasks/echo/types.d.ts"]);
  expect(await readFile(join(workspace, "tasks/echo/types.d.ts"), "utf8")).toBe(types["tasks/echo/types.d.ts"]);
  // The client recognises the server's generated files by the driver's own marker.
  expect(typesMarker).toBe(declarationsMarker);
});
