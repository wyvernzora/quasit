import { expect, test, vi } from "vitest";

import { listCommand } from "@quasit/client";

import { apiServer, call } from "../../support/api-workspace.js";
import { echo, put } from "../../support/server-workspace.js";

// A TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const run = async (port: number) => {
  const output = { log: vi.fn(), error: vi.fn() };
  const status = await listCommand(["--server", `http://127.0.0.1:${String(port)}`], output);
  return { status, log: output.log.mock.calls, error: output.error.mock.calls };
};

test("the command prints, indented, the JSON the endpoint answers and exits 0", async () => {
  const { port } = await apiServer({
    ...echo,
    "tasks/support/route/task.yaml":
      "description: Route\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n",
    "tasks/support/route/task.ts": "export default (input: object) => input;\n",
  });
  const answered = await call(port, "GET", "/contracts");
  expect(answered.status).toBe(200);
  expect(await run(port)).toEqual({ status: 0, log: [[JSON.stringify(answered.json, null, 2)]], error: [] });
});

test("an answer that is not 200 exits 1 with the API's code on one line and nothing on stdout", async () => {
  const { port, workspace } = await apiServer();
  await put(workspace, { "tasks/broken/task.yaml": "description: [unclosed\n" });
  expect(await run(port)).toEqual({ status: 1, log: [], error: [["The server answered 400 invalid"]] });
});
