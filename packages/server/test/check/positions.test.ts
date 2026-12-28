import { expect, test, vi } from "vitest";

import { apiServer } from "../support/api-workspace.js";
import { at, binding, checked, imports, manifest } from "../support/check-workspace.js";
import { put } from "../support/server-workspace.js";

// A check starts a worker that loads the TypeScript compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const bom = String.fromCharCode(0xfeff);
const loose = "{ type: object }";
const wrong = "const wrong: string = 1;\n";
const body = "export default (): Output => ({});\n";
const crlf = (text: string) => text.replaceAll("\n", "\r\n");

/** Where `token` is as an editor shows it: a byte order mark takes no column, a tab takes one. */
const shown = (text: string, token: string, after = "") => at(text.replace(/^\uFEFF/, ""), token, after);

const sources = {
  bom: bom + wrong + imports + body,
  crlf: crlf(imports + "\n" + wrong + body),
  tab: imports + "\t" + wrong + body,
  "bom-crlf": bom + crlf(wrong + imports + body),
};
const manifests = {
  bom: bom + manifest(loose, loose, binding("gone", "nowhere")),
  crlf: crlf(manifest(loose, loose, binding("gone", "nowhere"))),
  tab: manifest(loose, loose).trimEnd() + "\ntools: [\t{ alias: gone, target: nowhere }]\n",
  "bom-crlf": bom + crlf(manifest(loose, loose, binding("gone", "nowhere"))),
};
// In the order of the answer, by file.
const names = ["bom-crlf", "bom", "crlf", "tab"] as const;
const files = Object.fromEntries(
  names.flatMap(name => [
    [`tasks/${name}/task.ts`, sources[name]],
    [`tasks/${name}/task.yaml`, manifests[name]],
  ]),
);

/** The diagnostics of each task: its type error in task.ts and its failed binding in task.yaml. */
const expected = (name: keyof typeof sources, source = sources[name], yaml = manifests[name]) => [
  { file: `tasks/${name}/task.ts`, ...shown(source, "wrong"), code: "TS2322" },
  { file: `tasks/${name}/task.yaml`, ...shown(yaml, yaml.includes("[\t") ? "{ alias" : "alias: gone") },
];

test("positions count a line ending of CR LF once, a tab as one column and a byte order mark as none", async () => {
  const { port } = await apiServer(files);
  const answer = await checked(port);
  expect(answer.diagnostics).toMatchObject(names.flatMap(name => expected(name)));
});

test("a file an overlay supplies is placed as the same file on disk would be", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const replaced = bom + crlf("\t" + wrong + imports + body);
  const manifest = bom + crlf(manifests.tab);
  const answer = await checked(port, { overlay: { "tasks/tab/task.ts": replaced, "tasks/crlf/task.yaml": manifest } });
  const ordered = names.flatMap(name =>
    name === "tab" ? expected(name, replaced) : name === "crlf" ? expected(name, undefined, manifest) : expected(name),
  );
  expect(answer.diagnostics).toMatchObject(ordered);
});

test("a task.yaml that does not parse is placed as an editor shows it", async () => {
  const { port, workspace } = await apiServer();
  for (const text of [bom + "description: [\n", crlf("description: x\ndriver: [\n"), "description:\t[\n"]) {
    await put(workspace, { "tasks/x/task.yaml": text });
    const [diagnostic] = (await checked(port)).diagnostics;
    expect(diagnostic).toMatchObject({ file: "tasks/x/task.yaml", code: "invalid" });
    const last = text
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .filter(Boolean).length;
    expect([text, diagnostic?.line, diagnostic?.column]).toEqual([text, last + 1, 1]);
  }
});
