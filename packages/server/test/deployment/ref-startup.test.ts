import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";
import { openServer } from "@quasit/server";

import { commit, git, scratch } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { echoing, repository, serveAt } from "../support/ref-workspace.js";
import { fakeInference, put, serve, serverWorkspace, settingsFile } from "../support/server-workspace.js";

const manifest = "description: Test\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n";

/** Start a server at `ref` and expect it to fail with `message`, having opened no driver. */
async function refused(workspace: string, ref: string, message: string | RegExp) {
  const fake = fakeInference();
  const open = vi.fn(() => Promise.resolve(fake.driver));
  const opened = openServer({ workspace, ref, memory: true, env: {}, inference: open });
  await expect(opened).rejects.toMatchObject({ code: codes.invalid });
  await expect(opened).rejects.toThrow(message);
  expect(open).not.toHaveBeenCalled();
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

test("a commit with an invalid task starts with no tasks, naming the file at the commit, whatever the working tree holds", async () => {
  const { root, head } = await repository({ ...echoing("commit"), "tasks/bad/task.yaml": "description: Bad\n" });
  await put(root, { "tasks/bad/task.yaml": manifest, "tasks/bad/task.ts": "export default () => ({});\n" });
  const { server, port } = await serveAt(root, "main");
  expect([server.commit, server.tasks]).toEqual([head, 0]);
  const { problems } = (await call(port, "GET", "/settings")).json as { problems: { message: string }[] };
  expect(problems).toEqual([
    {
      path: "/workspace",
      code: "workspace_invalid",
      message: expect.stringMatching(`^${head.slice(0, 12)}:tasks/bad/task\\.yaml: `) as string,
    },
  ]);
  await serve(root);
});

test("a failure task the commit lacks is broken and starts the server, whatever the working tree holds", async () => {
  const { root } = await repository(echoing("commit"));
  await put(root, { "tasks/nope/task.yaml": manifest, "tasks/nope/task.ts": "export default () => ({});\n" });
  const settings = join(root, settingsFile);
  await writeFile(settings, JSON.stringify({ server: { onFailure: "nope" } }));
  const { port } = await serveAt(root, "main", undefined, settings);
  const { problems } = (await call(port, "GET", "/settings")).json as { problems: { path: string }[] };
  expect(problems.map(problem => problem.path)).toEqual(["/settings/server/onFailure"]);
  // The working tree holds the task, so a server over it finds the failure task.
  const tree = await serveAt(root, undefined, undefined, settings);
  expect((await call(tree.port, "GET", "/settings")).json).toMatchObject({ problems: [] });
});
