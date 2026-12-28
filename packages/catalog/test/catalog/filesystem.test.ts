import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import type { TaskFormat } from "@quasit/core";

import { taskCatalogContract } from "../../../../test/contracts/task-catalog.js";
import { code, metadata, workspace } from "../support/workspace.js";

describe("filesystemCatalog", () => {
  taskCatalogContract(async () => {
    const { catalog, put } = await workspace();
    const name = "support/route-ticket";
    await put(name + "/task.yaml", metadata);
    await put(name + "/task.txt", code);
    return {
      catalog,
      name,
      async edit() {
        await put(name + "/task.yaml", metadata.replace("Route", "Close"));
        await put(name + "/task.txt", "export default () => ({ closed: true })");
      },
    };
  });

  it("names no commit, because it reads a working tree", async () => {
    const { catalog, put } = await workspace();
    await put("x/task.yaml", metadata);
    await put("x/task.txt", code);
    expect(await catalog.snapshot()).not.toHaveProperty("commit");
  });

  it("changes the revision when only the implementation text changes, even if the artifact does not", async () => {
    const { root, put } = await workspace();
    const constant: TaskFormat = { file: "task.txt", prepare: () => () => ({ version: 1, payload: {} }) };
    const catalog = filesystemCatalog({ plain: constant }, root);
    await put("x/task.yaml", metadata);
    await put("x/task.txt", code);
    const { tasks: first } = await catalog.snapshot();
    await put("x/task.txt", code + "\n// edited");
    const { tasks: second } = await catalog.snapshot();
    expect(second.get("x")?.revision).not.toBe(first.get("x")?.revision);
    expect(second.get("x")?.artifact).toEqual(first.get("x")?.artifact);
  });

  it("changes the revision when only the manifest text changes, even if the parsed manifest does not", async () => {
    const { catalog, put } = await workspace();
    await put("x/task.yaml", metadata);
    await put("x/task.txt", code);
    const { tasks: first } = await catalog.snapshot();
    await put("x/task.yaml", "# reviewed\n" + metadata);
    const { tasks: second } = await catalog.snapshot();
    expect(second.get("x")?.revision).not.toBe(first.get("x")?.revision);
    expect(second.get("x")?.manifest).toEqual(first.get("x")?.manifest);
    expect(second.get("x")?.artifact).toEqual(first.get("x")?.artifact);
  });

  it("gives the format the implementation text unchanged, including a leading byte order mark", async () => {
    const { catalog, put } = await workspace();
    await put("x/task.yaml", metadata);
    await put("x/task.txt", "\uFEFF" + code);
    expect((await catalog.snapshot()).tasks.get("x")?.artifact).toEqual({
      version: 1,
      payload: { source: "\uFEFF" + code },
    });
  });

  it("keeps declared tool bindings and limits in the manifest", async () => {
    const { catalog, put } = await workspace();
    await put(
      "x/task.yaml",
      metadata +
        `
tools:
  - alias: getTicket
    target: support/get-ticket
    revision: abc
  - alias: closeTicket
    target: support/close-ticket
    expected:
      input: { type: object }
      output: { type: object, properties: { closed: { type: boolean } } }
  - alias: getNote
    target: storage/get
    with: { namespace: notes, scope: { shared: [true, 1] } }
  - alias: getAny
    target: storage/get
    with: {}
limits:
  timeoutMs: 500
  maxToolCalls: 4
  maxTokens: 0
`,
    );
    await put("x/task.txt", code);
    const manifest = (await catalog.snapshot()).tasks.get("x")?.manifest;
    expect(manifest?.tools).toEqual([
      { alias: "getTicket", target: "support/get-ticket", revision: "abc" },
      {
        alias: "closeTicket",
        target: "support/close-ticket",
        expected: {
          input: { type: "object" },
          output: { type: "object", properties: { closed: { type: "boolean" } } },
        },
      },
      { alias: "getNote", target: "storage/get", with: { namespace: "notes", scope: { shared: [true, 1] } } },
      { alias: "getAny", target: "storage/get" },
    ]);
    expect(manifest?.limits).toEqual({ timeoutMs: 500, maxToolCalls: 4, maxTokens: 0 });
  });

  it("defaults to tasks under the working directory in a fresh host", async () => {
    const { root, put } = await workspace();
    await put("one/task.yaml", metadata);
    await put("one/task.txt", code);
    const program = `import { filesystemCatalog } from ${JSON.stringify(import.meta.resolve("@quasit/catalog"))};
      const plain = { file: "task.txt", prepare: () => source => ({ version: 1, payload: { source } }) };
      console.log([...(await filesystemCatalog({ plain }).snapshot()).tasks.keys()].join(","));`;
    expect(
      execFileSync(process.execPath, ["--input-type=module", "-e", program], { cwd: root, encoding: "utf8" }).trim(),
    ).toBe("one");
  });
});
