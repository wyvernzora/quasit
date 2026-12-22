import { once } from "node:events";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { codes } from "@quasit/core";

import { commit, git, scratch } from "../../../test/git-fixture.js";

import { call } from "./api-workspace.js";
import { echoing, repository, serveAt } from "./ref-workspace.js";
import { put } from "./server-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const manifest = (extra = "") =>
  `description: Test\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n${extra}`;

/** A local HTTP service that answers every request with `status` and `{ "ok": true }`, closed when the test finishes. */
async function service(status = 200) {
  const server = createServer((_, response) => {
    response.statusCode = status;
    response.setHeader("content-type", "application/json");
    response.end('{"ok":true}');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    return new Promise(resolve =>
      server.close(() => {
        resolve(undefined);
      }),
    );
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port");
  return "http://127.0.0.1:" + String(address.port);
}

test("with a ref the committed task runs and records the commit; without one the working tree runs and records none", async () => {
  const { root, head } = await repository(echoing("commit"));
  await put(root, echoing("tree"));

  const atRef = await serveAt(root, "main");
  expect(atRef.server.commit).toBe(head);
  const { runId, output } = await atRef.server.engine.invoke("echo", {});
  expect(output).toEqual({ from: "commit" });
  const trace = await call(atRef.port, "GET", "/runs/" + runId);
  expect(trace.json).toMatchObject({ run: { runId, task: "echo", status: "succeeded", commit: head } });
  const listed = await call(atRef.port, "GET", "/runs");
  expect(listed.json).toEqual({ runs: [expect.objectContaining({ runId, commit: head })] });

  const tree = await serveAt(root);
  expect(tree.server.commit).toBeUndefined();
  const second = await tree.server.engine.invoke("echo", {});
  expect(second.output).toEqual({ from: "tree" });
  const { run } = (await call(tree.port, "GET", "/runs/" + second.runId)).json as { run: object };
  expect(run).toMatchObject({ runId: second.runId, status: "succeeded" });
  expect(run).not.toHaveProperty("commit");
  const { runs } = (await call(tree.port, "GET", "/runs")).json as { runs: object[] };
  expect(runs).toHaveLength(1);
  expect(runs[0]).not.toHaveProperty("commit");
});

test.each(["a repository whose working tree changed", "a bare clone of it"])(
  "every workspace file comes from the commit in %s",
  async kind => {
    const url = await service();
    const { root } = await repository({
      ...echoing("commit"),
      "quasit.yaml": "limits: { maxBytes: 1000 }\n",
      "connections.yaml": `api: { driver: http, baseUrl: "${url}" }\n`,
      "tasks/call/task.yaml": manifest("tools: [{ alias: api, target: api/request }]\n"),
      "tasks/call/task.ts":
        "export default async (_: object, { tools }) => ({ status: (await tools.api({ method: 'GET', path: '/' })).status });\n",
      "mounts.yaml": "bundle: { path: vendor/bundle }\n",
      "vendor/bundle/echo/task.yaml": manifest(),
      "vendor/bundle/echo/task.ts": "export default () => ({ mounted: true });\n",
    });
    await rm(join(root, "vendor"), { recursive: true });
    await rm(join(root, "tasks/call"), { recursive: true });
    await put(root, {
      ...echoing("tree"),
      "quasit.yaml": "limits: { maxBytes: 4000000 }\n",
      "connections.yaml": `other: { driver: http, baseUrl: "${url}" }\n`,
      "mounts.yaml": "elsewhere: { path: vendor/missing }\n",
    });
    let workspace = root;
    if (kind !== "a repository whose working tree changed") {
      workspace = join(await scratch(), "bare.git");
      git(root, "clone", "-q", "--bare", root, workspace);
    }

    const { server } = await serveAt(workspace, "main");
    expect(server.tasks).toBe(3);
    await expect(server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "commit" } });
    await expect(server.engine.invoke("echo", { text: "x".repeat(2000) })).rejects.toMatchObject({
      code: codes.limit,
    });
    await expect(server.engine.invoke("call", {})).resolves.toMatchObject({ output: { status: 200 } });
    await expect(server.engine.invoke("bundle/echo", {})).resolves.toMatchObject({ output: { mounted: true } });
  },
);

test("the configuration in force is the ref's, not HEAD's", async () => {
  const [ours, theirs] = [await service(200), await service(418)];
  const configured = (maxBytes: number, url: string) => ({
    "quasit.yaml": `limits: { maxBytes: ${String(maxBytes)} }\n`,
    "connections.yaml": `api: { driver: http, baseUrl: "${url}" }\n`,
  });
  const { root, head: release } = await repository({
    ...echoing("release"),
    ...configured(1000, ours),
    "tasks/call/task.yaml": manifest("tools: [{ alias: api, target: api/request }]\n"),
    "tasks/call/task.ts":
      "export default async (_: object, { tools }) => ({ status: (await tools.api({ method: 'GET', path: '/' })).status });\n",
  });
  git(root, "branch", "release");
  await put(root, configured(4000000, theirs));
  expect(commit(root)).not.toBe(release);

  const { server } = await serveAt(root, "release");
  expect(server.commit).toBe(release);
  await expect(server.engine.invoke("echo", { text: "x".repeat(2000) })).rejects.toMatchObject({
    code: codes.limit,
  });
  await expect(server.engine.invoke("call", {})).resolves.toMatchObject({ output: { status: 200 } });
});

test("a branch, an annotated tag and a full object name each name the commit that runs", async () => {
  const { root, head: first } = await repository(echoing("first"));
  git(root, "branch", "release");
  git(root, "tag", "-a", "-m", "First", "v1");
  await put(root, echoing("second"));
  const second = commit(root);
  for (const [ref, expected, from] of [
    ["release", first, "first"],
    ["v1", first, "first"],
    [first, first, "first"],
    ["main", second, "second"],
  ]) {
    const { server } = await serveAt(root, ref);
    expect(server.commit).toBe(expected);
    await expect(server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from } });
  }
});

test("a ref that moves after start-up changes nothing: a later run still records the start-up commit", async () => {
  const { root, head } = await repository(echoing("first"));
  const { server, port } = await serveAt(root, "main");
  await put(root, echoing("second"));
  expect(commit(root)).not.toBe(head);
  const { runId, output } = await server.engine.invoke("echo", {});
  expect(output).toEqual({ from: "first" });
  expect((await call(port, "GET", "/runs/" + runId)).json).toMatchObject({ run: { commit: head } });
});
