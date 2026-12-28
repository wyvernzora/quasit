import { join } from "node:path";

import { onTestFinished } from "vitest";

import { openServer } from "@quasit/server";

import { commit, init, scratch } from "../../../../test/git-fixture.js";

import { fakeInference, put } from "./server-workspace.js";

/** A task `echo` that returns its input with `from` set, so a run shows which version of the task ran. */
export function echoing(from: string) {
  return {
    "tasks/echo/task.yaml":
      "description: Return the input\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n",
    "tasks/echo/task.ts": `export default (input: object) => ({ ...input, from: ${JSON.stringify(from)} });\n`,
  };
}

/** A repository at `<scratch>/repo` whose first commit on `main` holds `files`. */
export async function repository(files: Record<string, string>) {
  const root = join(await scratch(), "repo");
  init(root);
  await put(root, files);
  return { root, head: commit(root) };
}

/**
 * Open a server over `workspace` at `ref`, or over its working tree without one, with the API on a free port and the
 * fake inference driver. It is closed when the test finishes.
 */
export async function serveAt(workspace: string, ref?: string, fake = fakeInference(), settings?: string) {
  const server = await openServer({
    workspace,
    ...(ref !== undefined && { ref }),
    memory: true,
    ...(settings !== undefined && { settings }),
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fake.driver),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  if (server.apiPort === undefined) {
    throw new Error("No API port");
  }
  return { server, fake, port: server.apiPort };
}
