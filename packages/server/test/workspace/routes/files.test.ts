import { expect, test, vi } from "vitest";

import { commit } from "../../../../../test/git-fixture.js";
import { apiServer, call } from "../../support/api-workspace.js";
import { repository, serveAt } from "../../support/ref-workspace.js";
import { put } from "../../support/server-workspace.js";

// A load of the workspace can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const manifest = "description: Echo\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n";
const code = "export default (input: object) => ({ ...input });\n";
const prompt = "Classify the message.\n";
const inference =
  "description: Classify\ndriver: inference\nmodel: fake/any\ninput: { type: object }\noutput: { type: object }\n";

const own = {
  "tasks/support/echo/task.yaml": manifest,
  "tasks/support/echo/task.ts": code,
  "tasks/support/classify/task.yaml": inference,
  "tasks/support/classify/task.md": prompt,
  "tasks/daily/task.yaml": manifest,
  "tasks/daily/task.ts": code,
  // Saved cases, an invalid one among them, which is listed so that it can be seen and put right.
  "tasks/support/echo/cases/one.json": '{ "input": { "id": 1 } }\n',
  "tasks/support/echo/cases/broken.json": "{ not a case\n",
};

/**
 * Files a load reads or skips that an overlay cannot name: a mount, a mounted task's case, a task named `cases` and its
 * case, a file in a cases/ directory that is no case file, a README, configuration and a task under workflows/, a
 * directory the catalog does not read.
 */
const others = {
  "mounts.yaml": "bundle:\n  path: vendor/bundle\n",
  "vendor/bundle/echo/task.yaml": manifest,
  "vendor/bundle/echo/task.ts": code,
  "vendor/bundle/echo/cases/one.json": "{}\n",
  "tasks/support/echo/cases/notes.md": "Notes.\n",
  "tasks/support/echo/cases/Upper.json": "{}\n",
  // A task the catalog loads but an overlay cannot name, since no path of an overlay may pass through cases/.
  "tasks/cases/task.yaml": manifest,
  "tasks/cases/task.ts": code,
  "tasks/cases/cases/one.json": "{}\n",
  "tasks/support/echo/README.md": "Echo.\n",
  "quasit.yaml": "captureConversation: false\n",
  "workflows/flow/task.yaml": manifest,
  "workflows/flow/task.ts": code,
};

const sorted = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).sort());

test("answers the files and cases of the workspace's own tasks by their paths, read again for each request", async () => {
  const { port, workspace } = await apiServer({ ...own, ...others });
  const first = await call(port, "GET", "/files");
  expect(first.status).toBe(200);
  expect(first.headers["cache-control"]).toBe("no-store");
  expect(first.json).toEqual({ files: sorted(own), overlays: false });
  expect(Object.keys((first.json as { files: object }).files)).toEqual(Object.keys(sorted(own)));
  const changed = code.replace("...input", "...input, changed: true");
  const added = { "tasks/added/task.yaml": manifest, "tasks/added/task.ts": code, "tasks/added/cases/a.json": "{}\n" };
  await put(workspace, { "tasks/support/echo/task.ts": changed, ...added });
  const files = sorted({ ...own, "tasks/support/echo/task.ts": changed, ...added });
  expect((await call(port, "GET", "/files")).json).toEqual({ files, overlays: false });
});

test("says that overlays are allowed when the server allows them", async () => {
  const { port } = await apiServer(own, undefined, {}, { overlays: true });
  expect((await call(port, "GET", "/files")).json).toEqual({ files: sorted(own), overlays: true });
});

test("POST is answered 405 with Allow: GET, HEAD, since no request writes the working tree", async () => {
  const { port } = await apiServer(own, undefined, {}, { overlays: true });
  const got = await call(port, "POST", "/files", JSON.stringify({ overlay: { "tasks/daily/task.ts": null } }));
  expect([got.status, got.headers.allow, got.json]).toEqual([405, "GET, HEAD", { code: "method_not_allowed" }]);
});

test("answers a workspace the catalog refuses with the catalog's message", async () => {
  const { port, workspace } = await apiServer(own);
  await put(workspace, { "tasks/broken/task.yaml": "description: [\n", "tasks/broken/task.ts": code });
  const got = await call(port, "GET", "/files");
  expect(got.status).toBe(400);
  // The file is named from the workspace root, as a check names it, and nothing says where the server keeps it.
  expect(got.json).toEqual({
    code: "invalid",
    message: expect.stringMatching(/^tasks\/broken\/task\.yaml: /) as string,
  });
  expect(got.text).not.toContain(workspace);
});

test("with --ref answers the files of the deployed commit and names it, whatever the working tree holds", async () => {
  const { root, head } = await repository(own);
  const { port } = await serveAt(root, "main");
  await put(root, { "tasks/support/echo/task.ts": code.replace("...input", "...input, later: true") });
  await put(root, { "tasks/support/echo/cases/later.json": "{}\n" });
  commit(root);
  await put(root, { "tasks/support/echo/task.yaml": "description: [\n", "tasks/support/echo/cases/one.json": "{}\n" });
  expect((await call(port, "GET", "/files")).json).toEqual({
    files: sorted(own),
    commit: head,
    overlays: false,
  });
});
