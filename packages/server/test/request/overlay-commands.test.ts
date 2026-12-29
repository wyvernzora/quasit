import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import type { ReadRun200 } from "@quasit/api";
import { checkCommand, runCommand, testCommand } from "@quasit/client";
import { openServer } from "@quasit/server";

import { captured } from "../support/case-workspace.js";
import { echoing, repository } from "../support/ref-workspace.js";
import { fakeInference, put } from "../support/server-workspace.js";

// Each run starts a TypeScript worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** A server at `main` of `root`, with or without `--overlays`, closed when the test finishes. */
async function serveCommit(root: string, overlays: boolean) {
  const fake = fakeInference();
  const server = await openServer({
    workspace: root,
    ref: "main",
    overlays,
    memory: true,
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fake.driver),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  return `http://127.0.0.1:${String(server.apiPort)}`;
}

/** A repository whose commit says `deployed`, and whose checkout now says `checkout` and holds a case expecting it. */
async function changedCheckout() {
  const { root } = await repository(echoing("deployed"));
  await put(root, echoing("checkout"));
  await mkdir(join(root, "tasks/echo/cases"));
  await writeFile(join(root, "tasks/echo/cases/changed.json"), JSON.stringify({ expect: { from: "checkout" } }));
  return root;
}

test("run, test and check against a server at a commit execute the checkout's version of a task", async () => {
  const root = await changedCheckout();
  const server = await serveCommit(root, true);
  const args = ["--server", server, "--workspace", root];
  const ran = await captured(runCommand, ["echo", ...args]);
  expect(ran.status).toBe(0);
  const { run, events } = JSON.parse(ran.log[0] ?? "") as ReadRun200;
  expect(run.status).toBe("succeeded");
  expect(String(run.overlayDigest)).toMatch(/^[0-9a-f]{64}$/);
  expect(events.find(event => event.type === "finished")?.output).toEqual({ value: { from: "checkout" } });
  expect(await captured(testCommand, args)).toEqual({ status: 0, log: ["ok echo changed"], error: [] });
  expect((await captured(checkCommand, args)).status).toBe(0);
});

test("a server at a commit without --overlays is named as one to start with it", async () => {
  const root = await changedCheckout();
  const server = await serveCommit(root, false);
  const line = "The server answered 403 overlays_off: start it with --overlays to send a checkout's changes";
  const args = ["--server", server, "--workspace", root];
  expect(await captured(runCommand, ["echo", ...args])).toEqual({ status: 1, log: [], error: [line] });
  expect(await captured(testCommand, args)).toEqual({ status: 1, log: ["FAIL echo changed", "  " + line], error: [] });
});

test("run and test print the server's refusal of a checkout it cannot load, which names the file", async () => {
  const root = await changedCheckout();
  await writeFile(join(root, "tasks/echo/task.yaml"), "driver: [\n");
  const server = await serveCommit(root, true);
  const args = ["--server", server, "--workspace", root];
  const line =
    /^The server answered 400 invalid: "[0-9a-f]{12}:tasks\/echo\/task\.yaml: Invalid YAML \(BAD_INDENT\) at line 2, column 1"$/;
  const ran = await captured(runCommand, ["echo", ...args]);
  expect(ran).toMatchObject({ status: 1, log: [] });
  expect(ran.error).toHaveLength(1);
  expect(ran.error[0]).toMatch(line);
  const tested = await captured(testCommand, args);
  expect(tested).toMatchObject({ status: 1, error: [] });
  expect(tested.log).toHaveLength(2);
  expect(tested.log[0]).toBe("FAIL echo changed");
  expect(tested.log[1]?.slice(2)).toMatch(line);
});
