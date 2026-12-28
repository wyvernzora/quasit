import { readFile } from "node:fs/promises";

import { expect, test } from "vitest";

import { apiServer, call } from "../support/api-workspace.js";
import { echo } from "../support/server-workspace.js";

const { version } = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8")) as {
  version: string;
};

test("GET /server answers the server package's version and nothing else, also when the workspace does not load", async () => {
  for (const files of [echo, { ...echo, "tasks/bad/task.yaml": "description: Bad\n" }]) {
    const { port } = await apiServer(files);
    const got = await call(port, "GET", "/server");
    expect([got.status, got.json]).toEqual([200, { version }]);
    const head = await call(port, "HEAD", "/server");
    expect([head.status, head.text]).toEqual([200, ""]);
  }
});

test("another method on /server is 405 with Allow", async () => {
  const { port } = await apiServer();
  const got = await call(port, "POST", "/server", "{}");
  expect([got.status, got.headers.allow, got.json]).toEqual([405, "GET, HEAD", { code: "method_not_allowed" }]);
});
