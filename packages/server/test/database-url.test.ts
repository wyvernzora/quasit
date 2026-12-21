import { expect, test } from "vitest";

import { openServer } from "@quasit/server";

import { echo, fakeInference, serverWorkspace } from "./server-workspace.js";

test("an empty DATABASE_URL keeps history in files", async () => {
  const workspace = await serverWorkspace(echo);
  const server = await openServer({
    workspace,
    env: { DATABASE_URL: "" },
    inference: () => Promise.resolve(fakeInference().driver),
  });
  try {
    expect(server.history).toBe("files");
    const { runId } = await server.engine.invoke("echo", {});
    expect((await server.engine.runs.read(runId))?.status).toBe("succeeded");
  } finally {
    await server.close({ graceMs: 0 });
  }
});
