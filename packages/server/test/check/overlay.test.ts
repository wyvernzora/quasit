import { onTestFinished, expect, test, vi } from "vitest";

import { openServer } from "@quasit/server";

import { serveMcp, text } from "../../../driver-mcp/test/mcp-server.js";
import { secret } from "../../../driver-mcp/test/server.js";
import { apiServer, call, runs } from "../support/api-workspace.js";
import { at, binding, checked, contents, imports, manifest } from "../support/check-workspace.js";
import { repository } from "../support/ref-workspace.js";
import { connectionSettings, fakeInference, inference, put, settingsFile } from "../support/server-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

const loose = "{ type: object }";
const ts = (name: string, body = "export default (): Output => ({});\n", tools = "") => ({
  [`tasks/${name}/task.yaml`]: manifest(loose, loose, tools),
  [`tasks/${name}/task.ts`]: imports + body,
});
const files = {
  ...ts("kept"),
  ...ts("replaced"),
  ...ts("deleted"),
  ...ts("caller", "export default (): Output => ({});\n", binding("ask", "classify") + binding("look", "wiki/search")),
  "tasks/classify/task.yaml": inference("fake/any"),
  "tasks/classify/task.md": "Classify.\n",
};
const broken = "export default (): Output => {\n  const wrong: string = 1;\n  return { wrong };\n};\n";
const overlay = {
  "tasks/replaced/task.ts": imports + broken,
  "tasks/added/task.yaml": manifest(loose, loose),
  "tasks/added/task.ts": imports + "export default (): Output => ({});\n",
  "tasks/deleted/task.yaml": null,
  "tasks/deleted/task.ts": null,
};

test("without --overlays a body with an overlay is refused before anything is read, and one without is checked", async () => {
  const { port, workspace } = await apiServer(files);
  // Neither the overlay's own fault nor a workspace that no longer loads is found: nothing is read.
  await put(workspace, { "tasks/kept/task.yaml": "description: [\n" });
  for (const body of [{ overlay }, { overlay: { "../escape": "x" } }, { overlay: 1 }]) {
    const got = await call(port, "POST", "/check", JSON.stringify(body));
    expect({ status: got.status, json: got.json }).toEqual({ status: 403, json: { code: "overlays_off" } });
  }
  expect((await checked(port)).diagnostics).toMatchObject([{ file: "tasks/kept/task.yaml", code: "invalid" }]);
});

test("with --overlays the overlaid files are checked, and nothing runs, is called or is written", async () => {
  const calls: string[] = [];
  const wiki = await serveMcp([
    { definition: { name: "search", inputSchema: { type: "object" } }, call: () => (calls.push("search"), text("")) },
  ]);
  const connections = `wiki:\n  driver: mcp\n  url: ${wiki.url}\n  auth: { header: Authorization, secret: token }\n`;
  const workspace = { ...files, [settingsFile]: connectionSettings(connections) };
  const fake = fakeInference();
  const opened = vi.spyOn(fake.driver, "open");
  const {
    port,
    server,
    workspace: root,
  } = await apiServer(workspace, fake.driver, { token: secret }, { overlays: true });
  const before = await contents(root);
  const plain = await checked(port);
  expect(plain).toMatchObject({ ok: true, diagnostics: [] });
  const answer = await checked(port, { overlay });
  expect(answer.diagnostics).toEqual([
    {
      file: "tasks/replaced/task.ts",
      ...at(imports + broken, "wrong"),
      code: "TS2322",
      message: expect.any(String) as string,
    },
  ]);
  expect(Object.keys(answer.types).sort()).toEqual([
    "tasks/added/types.d.ts",
    "tasks/caller/types.d.ts",
    "tasks/kept/types.d.ts",
    "tasks/replaced/types.d.ts",
  ]);
  expect(Object.keys(plain.types)).toContain("tasks/deleted/types.d.ts");
  expect(await contents(root)).toEqual(before);
  expect(await runs(server)).toEqual([]);
  expect(opened).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
});

test("with --overlays an overlay the catalog refuses is answered invalid with its message", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const got = await call(port, "POST", "/check", JSON.stringify({ overlay: { "../escape": "x" } }));
  expect({ status: got.status, json: got.json }).toEqual({
    status: 400,
    json: { code: "invalid", message: 'Overlay "../escape": Expected a relative path with no empty, . or .. segment' },
  });
});

test("with --ref the check names the commit and leaves the repository as it was", async () => {
  const { root, head } = await repository({ ...files, ...ts("caller") });
  const server = await openServer({
    workspace: root,
    ref: "main",
    memory: true,
    env: {},
    apiPort: 0,
    overlays: true,
    inference: () => Promise.resolve(fakeInference().driver),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const before = await contents(root);
  const answer = await checked(server.apiPort ?? 0, { overlay });
  expect(answer).toMatchObject({
    ok: false,
    commit: head,
    diagnostics: [{ file: "tasks/replaced/task.ts", code: "TS2322" }],
  });
  expect(Object.keys(answer.types)).toContain("tasks/added/types.d.ts");
  // A load the overlay breaks names the commit too.
  const unparsable = { "tasks/replaced/task.ts": "export default (: Output => ({});\n" };
  expect(await checked(server.apiPort ?? 0, { overlay: unparsable })).toMatchObject({
    ok: false,
    commit: head,
    diagnostics: [{ file: "tasks/replaced/task.ts", code: "invalid" }],
  });
  expect(await contents(root)).toEqual(before);
});
