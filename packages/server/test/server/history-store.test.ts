import { expect, test } from "vitest";

import { codes } from "@quasit/core";
import { openServer } from "@quasit/server";

import { echo, fakeInference, serverWorkspace } from "../support/server-workspace.js";

const neither =
  "Set DATABASE_URL to keep run history in Postgres, or pass --memory to keep it in memory until the server stops";
const both = "DATABASE_URL and --memory both choose where run history is kept: give one";

test("an empty DATABASE_URL counts as none, so memory keeps history in memory", async () => {
  const workspace = await serverWorkspace(echo);
  const server = await openServer({
    workspace,
    memory: true,
    env: { DATABASE_URL: "" },
    inference: () => Promise.resolve(fakeInference().driver),
  });
  try {
    expect(server.history).toBe("memory");
    const { runId } = await server.engine.invoke("echo", {});
    expect((await server.engine.runs.read(runId))?.status).toBe("succeeded");
  } finally {
    await server.close({ graceMs: 0 });
  }
});

test("the storage chosen when start-up begins is the one opened, whatever env says later", async () => {
  const workspace = await serverWorkspace(echo);
  const env: Record<string, string | undefined> = {};
  const opening = openServer({
    workspace,
    memory: true,
    env,
    inference: () => Promise.resolve(fakeInference().driver),
  });
  // Nothing listens on port 1, so a server that read this would fail to open the database.
  env.DATABASE_URL = "postgres://u:planted@127.0.0.1:1/d";
  const server = await opening;
  try {
    expect(server.history).toBe("memory");
  } finally {
    await server.close({ graceMs: 0 });
  }
});

test.each([
  ["neither a database nor memory", {}, neither],
  ["an empty DATABASE_URL without memory", { env: { DATABASE_URL: "" } }, neither],
  ["memory: false", { memory: false }, neither],
  ["both a database and memory", { memory: true, env: { DATABASE_URL: "postgres://u:planted@127.0.0.1:1/d" } }, both],
])("a host with %s is refused before the workspace is read", async (_, host, message) => {
  let drivers = 0;
  const opening = openServer({
    // A workspace that does not exist would fail start-up at its first read with another message.
    workspace: "/nonexistent-quasit-workspace",
    env: {},
    ...host,
    inference: () => {
      drivers++;
      return Promise.resolve(fakeInference().driver);
    },
  });
  await expect(opening).rejects.toMatchObject({ code: codes.invalid, message });
  expect(drivers).toBe(0);
});
