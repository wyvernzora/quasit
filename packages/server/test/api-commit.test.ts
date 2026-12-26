import { expect, test, vi } from "vitest";

import { serveMcp, text } from "../../driver-mcp/test/mcp-server.js";

import { apiServer, call } from "./api-workspace.js";
import { echoing } from "./ref-workspace.js";
import { api, base, pullServer, pullSettings } from "./pull-workspace.js";
import { settingsFile } from "./server-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

test("GET /commit names the deployed commit, and the new one once a pull has moved it", async () => {
  const { port, head, advance, pull } = await pullServer();
  expect(await call(port, "GET", "/commit")).toMatchObject({ status: 200, json: { commit: head } });
  const next = await advance(echoing("second"));
  expect((await pull()).json).toMatchObject({ commit: next, changed: true });
  expect(await call(port, "GET", "/commit")).toMatchObject({ status: 200, json: { commit: next } });
  const posted = await call(port, "POST", "/commit", "{}");
  expect({ status: posted.status, allow: posted.headers.allow }).toEqual({ status: 405, allow: "GET, HEAD" });
});

test("GET /commit of a server that reads a working tree names none", async () => {
  const { port } = await apiServer();
  expect(await call(port, "GET", "/commit")).toMatchObject({ status: 200, json: {} });
  expect((await call(port, "GET", "/commit")).text).toBe("{}");
});

test("GET /commit asks no connection for its tools, as a listing would", async () => {
  let listed = 0;
  const wiki = await serveMcp([
    {
      get definition() {
        listed++;
        return { name: "search", inputSchema: { type: "object" as const } };
      },
      call: () => text(""),
    },
  ]);
  const settings = pullSettings({ api, wiki: { driver: "mcp", url: wiki.url } });
  const { port, head } = await pullServer({ ...base, [settingsFile]: settings });
  expect(await call(port, "GET", "/commit")).toMatchObject({ status: 200, json: { commit: head } });
  expect(listed).toBe(0);
  // The connection does list, so a listing would have asked it.
  expect((await call(port, "GET", "/contracts")).text).toContain("wiki/search");
  expect(listed).toBeGreaterThan(0);
});
