import { symlink } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";
import { openServer } from "@quasit/server";

import { commit, git, scratch } from "../../../test/git-fixture.js";

import { echoing, repository } from "./ref-workspace.js";
import { fakeInference, put, serve, serverWorkspace } from "./server-workspace.js";

const connections = vi.hoisted(() => ({ closed: 0 }));

vi.mock("@quasit/connections", async original => {
  const actual = await original<typeof import("@quasit/connections")>();
  return {
    ...actual,
    loadConnections(...args: Parameters<typeof actual.loadConnections>) {
      const loaded = actual.loadConnections(...args);
      return {
        ...loaded,
        close() {
          connections.closed++;
          return loaded.close();
        },
      };
    },
  };
});

const flow = (extra: string) => ({
  "workflows/flow/task.yaml": `description: Flow\ndriver: typescript\ninput: { type: object, properties: { items: { type: array } } }\noutput: { type: object }\n${extra}`,
  "workflows/flow/task.ts": "export default () => ({});\n",
});
const http = "{ driver: http, baseUrl: http://127.0.0.1:9 }";
const manifest = "description: Test\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n";

/** Start a server at `ref` and expect it to fail with `message`, having opened no driver and closed what it loaded. */
async function refused(workspace: string, ref: string, message: string | RegExp, closed = 0) {
  connections.closed = 0;
  const fake = fakeInference();
  const open = vi.fn(() => Promise.resolve(fake.driver));
  const opened = openServer({ workspace, ref, memory: true, env: {}, inference: open });
  await expect(opened).rejects.toMatchObject({ code: codes.invalid });
  await expect(opened).rejects.toThrow(message);
  expect(open).not.toHaveBeenCalled();
  expect(connections.closed).toBe(closed);
}

test("an unknown ref fails start-up naming it", async () => {
  const { root } = await repository(echoing("commit"));
  await refused(root, "missing", /^Not a commit: "missing": /);
});

test("a shallow clone fails start-up because ancestry cannot be trusted in it", async () => {
  const { root } = await repository(echoing("first"));
  await put(root, echoing("second"));
  commit(root);
  const shallow = join(await scratch(), "shallow");
  git(root, "clone", "-q", "--depth=1", "file://" + root, shallow);
  await refused(
    shallow,
    "main",
    `${shallow} is a shallow clone, and ancestry cannot be trusted in a shallow repository: the clone must be complete`,
  );
});

test("a path that is not a repository fails start-up naming it", async () => {
  const workspace = await serverWorkspace(echoing("tree"));
  await refused(workspace, "main", `${workspace} is not a git repository: it has no .git directory, HEAD and objects`);
});

test("a quasit.yaml at the commit's root that is a symbolic link fails start-up naming it", async () => {
  const { root } = await repository({ ...echoing("commit"), "limits.yaml": "limits: {}\n" });
  await symlink("limits.yaml", join(root, "quasit.yaml"));
  const head = commit(root);
  await refused(root, "main", "Symlink not allowed: " + head.slice(0, 12) + ":quasit.yaml");
});

test("a commit with an invalid task fails start-up naming the file at the commit", async () => {
  const { root, head } = await repository({ ...echoing("commit"), "tasks/bad/task.yaml": "description: Bad\n" });
  await put(root, { "tasks/bad/task.yaml": manifest, "tasks/bad/task.ts": "export default () => ({});\n" });
  await refused(root, "main", head.slice(0, 12) + ":tasks/bad/task.yaml: ");
  await serve(root);
});

test.each([
  [
    "a trigger whose source is unknown",
    flow("triggers: [{ source: nope, every: 60 }]\n"),
    "Trigger 0 of flow: Unknown source task nope",
    0,
  ],
  [
    "an onFailure task that is missing",
    { "quasit.yaml": "onFailure: nope\n" },
    "quasit.yaml: No task named nope at /onFailure",
    0,
  ],
  [
    "a connection with a reserved name",
    { "connections.yaml": `kv: ${http}\n` },
    "connections.yaml: The connection name kv is reserved for the server's own tools",
    1,
  ],
  [
    "a mount named like a connection",
    {
      "connections.yaml": `api: ${http}\n`,
      "mounts.yaml": "api: { path: vendor/bundle }\n",
      "vendor/bundle/echo/task.yaml": manifest,
      "vendor/bundle/echo/task.ts": "export default () => ({});\n",
    },
    "mounts.yaml: The mount name api is taken by a connection",
    1,
  ],
])(
  "the start-up checks refuse %s at the commit, whatever the working tree holds",
  async (_, files, message, closed) => {
    const { root } = await repository({ ...echoing("commit"), ...files });
    await put(root, { "quasit.yaml": "", "connections.yaml": "", "mounts.yaml": "{}\n", ...flow("") });
    await refused(root, "main", message, closed);
    // The working tree, which no longer holds the broken file, starts.
    await serve(root);
  },
);
