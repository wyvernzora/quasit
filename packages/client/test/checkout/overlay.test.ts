import { once } from "node:events";
import { mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { checkCommand, runCommand, testCommand } from "@quasit/client";

import { commit, git, init, scratch } from "../../../../test/git-fixture.js";
import { capture } from "../support/run-stub.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const clean = {
  ok: true,
  diagnostics: [],
  unreachable: [],
  unusable: [],
  unverified: [],
  references: [],
  unreferenced: [],
  types: {},
};
const done = { run: { runId: "r1", task: "a", startedAt: 1, status: "succeeded" }, events: [] };

/**
 * A server that names `commit` at `GET /commit`, answers `POST /check`, `POST /runs` and reads, and keeps each body. With
 * a `refusal` it answers each POST with that status and body instead.
 */
async function commitServer(named: object, refusal?: readonly [number, object]) {
  const bodies: unknown[] = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      const send = (status: number, body: unknown) =>
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (request.url === "/commit") {
        return void send(200, named);
      }
      if (request.method === "GET") {
        return void send(200, done);
      }
      bodies.push(JSON.parse(text));
      if (refusal) {
        return void send(...refusal);
      }
      send(request.url === "/runs" ? 202 : 200, request.url === "/runs" ? { runId: "r1" } : clean);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    server.close();
    if (server.listening) {
      await once(server, "close");
    }
  });
  return { url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, bodies };
}

async function put(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

const yaml = "description: x\n";

/**
 * A checkout named `name` whose first commit, the one the server runs, holds a few tasks, and that has changed since.
 */
async function changedCheckout(name = "checkout") {
  const root = join(await realpath(await scratch()), name);
  init(root);
  await put(root, {
    "tasks/a/task.yaml": yaml,
    "tasks/a/task.ts": "export default () => ({});\n",
    "tasks/a/README.md": "about a\n",
    "tasks/a/cases/one.json": "{}",
    "tasks/gone/task.yaml": yaml,
    "tasks/gone/task.ts": "export default () => ({});\n",
    "quasit.yaml": "maxSessions: 2\n",
    ".gitignore": "tasks/ignored/\n",
  });
  const deployed = commit(root);
  // Committed after the server's commit, and so a difference too.
  await put(root, { "tasks/later/task.yaml": yaml });
  commit(root);
  await put(root, {
    "tasks/a/task.ts": "export default () => ({ changed: true });\n",
    "tasks/a/README.md": "changed\n",
    "tasks/a/cases/one.json": '{"input":{}}',
    "tasks/a/cases/two.json": "{}",
    "tasks/staged/task.yaml": yaml,
    "tasks/w/task.md": "Untracked\n",
    "tasks/w/notes.txt": "Untracked, not a task file\n",
    "workflows/v/task.md": "Untracked, outside tasks/\n",
    "tasks/ignored/task.yaml": yaml,
    "quasit.yaml": "maxSessions: 3\n",
  });
  // A link the server would refuse is not sent, even to a task file inside the checkout.
  await mkdir(join(root, "tasks/link"));
  await symlink(join(root, "tasks/a/task.yaml"), join(root, "tasks/link/task.yaml"));
  git(root, "add", "tasks/staged/task.yaml");
  await rm(join(root, "tasks/gone/task.ts"));
  return { root, deployed };
}

const sent = {
  "tasks/a/task.ts": "export default () => ({ changed: true });\n",
  "tasks/gone/task.ts": null,
  "tasks/later/task.yaml": yaml,
  "tasks/staged/task.yaml": yaml,
  "tasks/w/task.md": "Untracked\n",
};

test("check, run and test send the task files that differ from the server's commit, and nothing else", async () => {
  const { root, deployed } = await changedCheckout();
  await put(root, { "tasks/a/cases/three.json": "{}" });
  const { url, bodies } = await commitServer({ commit: deployed });
  const args = ["--server", url, "--workspace", root];
  expect((await capture(checkCommand, args)).status).toBe(0);
  expect((await capture(runCommand, ["a", ...args])).status).toBe(0);
  expect((await capture(testCommand, ["a", ...args])).status).toBe(0);
  expect(bodies).toEqual([
    { overlay: sent },
    { task: "a", input: {}, test: {}, overlay: sent },
    ...["one", "three", "two"].map(() => ({ task: "a", input: {}, test: {}, overlay: sent })),
  ]);
});

test("a checkout whose path ends in a space is the top of its checkout", async () => {
  const { root, deployed } = await changedCheckout("checkout ");
  const { url, bodies } = await commitServer({ commit: deployed });
  expect(await capture(checkCommand, ["--server", url, "--workspace", root])).toMatchObject({ status: 0, error: [] });
  expect(bodies).toEqual([{ overlay: sent }]);
});

test("a changed task file that is not UTF-8 fails the command, naming it, and nothing is sent", async () => {
  const { root, deployed } = await changedCheckout();
  await writeFile(join(root, "tasks/a/task.ts"), Buffer.from([0x2f, 0x2f, 0xff, 0x0a]));
  const { url, bodies } = await commitServer({ commit: deployed });
  expect(await capture(checkCommand, ["--server", url, "--workspace", root])).toEqual({
    status: 1,
    log: [],
    error: [`The checkout's file ${JSON.stringify(join(root, "tasks/a/task.ts"))} could not be read as UTF-8 text`],
  });
  expect(bodies).toEqual([]);
});

test("check, run and test leave out a case that is not UTF-8 before anything reads it", async () => {
  const { root, deployed } = await changedCheckout();
  await mkdir(join(root, "tasks/staged/cases"));
  for (const name of ["changed", "untracked"]) {
    await writeFile(join(root, `tasks/staged/cases/${name}.json`), Buffer.from([0x7b, 0xff, 0x7d]));
  }
  // Added to the index, so git names it among the files that differ from the server's commit.
  git(root, "add", "tasks/staged/cases/changed.json");
  const { url, bodies } = await commitServer({ commit: deployed });
  const args = ["--server", url, "--workspace", root];
  expect(await capture(checkCommand, args)).toMatchObject({ status: 0, error: [] });
  expect(await capture(runCommand, ["a", ...args])).toMatchObject({ status: 0, error: ["Started the run r1"] });
  expect(await capture(testCommand, ["a", ...args])).toMatchObject({ status: 0, error: [] });
  expect(bodies).toEqual([
    { overlay: sent },
    { task: "a", input: {}, test: {}, overlay: sent },
    ...["one", "two"].map(() => ({ task: "a", input: {}, test: {}, overlay: sent })),
  ]);
});

test("a run under an overlay is given as long to start as a check, and one without it 30 seconds", async () => {
  const { root, deployed } = await changedCheckout();
  const { url } = await commitServer({ commit: deployed });
  const timeouts = vi.spyOn(AbortSignal, "timeout");
  expect((await capture(runCommand, ["a", "--server", url, "--workspace", root])).status).toBe(0);
  expect((await capture(testCommand, ["a", "--server", url, "--workspace", root])).status).toBe(0);
  // GET /commit, POST /runs and a read for the run, then the same for each of the two cases.
  expect(timeouts.mock.calls.map(([ms]) => ms)).toEqual([
    30_000, 120_000, 30_000, 30_000, 120_000, 30_000, 120_000, 30_000,
  ]);
  timeouts.mockClear();
  const reading = await commitServer({});
  expect((await capture(runCommand, ["a", "--server", reading.url, "--workspace", root])).status).toBe(0);
  expect(timeouts.mock.calls.map(([ms]) => ms)).toEqual([30_000, 30_000, 30_000]);
});

test("a changed submodule is a warning and is not sent", async () => {
  const base = await scratch();
  const library = join(base, "library");
  init(library);
  await put(library, { "tasks/m/task.yaml": yaml });
  commit(library);
  const root = join(base, "checkout");
  init(root);
  await put(root, { "tasks/a/task.yaml": yaml });
  git(root, "submodule", "add", "-q", library, "vendor/library");
  const deployed = commit(root);
  await put(join(root, "vendor/library"), { "tasks/m/task.yaml": "description: changed\n" });
  git(join(root, "vendor/library"), "commit", "-qam", "Change the mounted task");
  const { url, bodies } = await commitServer({ commit: deployed });
  const result = await capture(checkCommand, ["--server", url, "--workspace", root]);
  expect(result).toMatchObject({
    status: 0,
    error: ["The submodule vendor/library differs from the server's commit and cannot be sent"],
  });
  expect(bodies).toEqual([{}]);
});

test("a checkout that does not differ, or a server that names no commit, sends no overlay", async () => {
  const { root } = await changedCheckout();
  const reading = await commitServer({});
  expect(await capture(checkCommand, ["--server", reading.url, "--workspace", root])).toMatchObject({
    status: 0,
    error: [],
  });
  const unchanged = join(await realpath(await scratch()), "unchanged");
  init(unchanged);
  await put(unchanged, { "tasks/a/task.yaml": yaml });
  const same = await commitServer({ commit: commit(unchanged) });
  const args = ["--server", same.url, "--workspace", unchanged];
  expect(await capture(checkCommand, args)).toMatchObject({ status: 0, error: [] });
  expect([...reading.bodies, ...same.bodies]).toEqual([{}, {}]);
});

test("a commit the checkout does not hold says to fetch it and sends nothing", async () => {
  const { root } = await changedCheckout();
  const missing = "0123456789abcdef0123456789abcdef01234567";
  const { url, bodies } = await commitServer({ commit: missing });
  expect(await capture(checkCommand, ["--server", url, "--workspace", root])).toEqual({
    status: 1,
    log: [],
    error: ["The checkout does not hold the server's commit 0123456789ab: fetch it, then try again"],
  });
  expect(bodies).toEqual([]);
});

test("a directory that is not the top of a checkout is a warning, and no overlay is sent", async () => {
  const { root, deployed } = await changedCheckout();
  const plain = await scratch();
  await symlink(join(root, "tasks"), join(plain, "tasks"));
  const { url, bodies } = await commitServer({ commit: deployed });
  for (const workspace of [plain, join(root, "tasks")]) {
    expect(await capture(checkCommand, ["--server", url, "--workspace", workspace])).toMatchObject({
      status: 0,
      error: [
        `${workspace} is not the top of a git checkout, so the server runs its commit ${deployed.slice(0, 12)} unchanged`,
      ],
    });
  }
  expect(bodies).toEqual([{}, {}]);
});

test.each([
  [{ commit: "main" }, "The server's answer is not a commit"],
  [{ commit: 7 }, "The server's answer is not a commit"],
  [[], "The server's answer is not a JSON object"],
])("a commit answered as %j is refused", async (named, line) => {
  const { url, bodies } = await commitServer(named);
  expect(await capture(checkCommand, ["--server", url])).toEqual({
    status: 1,
    log: [],
    error: [line],
  });
  expect(bodies).toEqual([]);
});

test("a server without --overlays is named as such", async () => {
  const { root, deployed } = await changedCheckout();
  const { url } = await commitServer({ commit: deployed }, [403, { code: "overlays_off" }]);
  const line = "The server answered 403 overlays_off: start it with --overlays to send a checkout's changes";
  expect((await capture(runCommand, ["a", "--server", url, "--workspace", root])).error).toEqual([line]);
});

test.each([
  ["check", checkCommand, []],
  ["run", runCommand, ["a"]],
  ["test", testCommand, ["a"]],
] as const)(
  "%s prints the message of the server's refusal of an overlay on one escaped line",
  async (_, command, args) => {
    const { root, deployed } = await changedCheckout();
    const message = 'Overlay "tasks/a/task.ts": not a module\n\u001b[31m\u009b';
    const { url } = await commitServer({ commit: deployed }, [400, { code: "invalid", message }]);
    const { error, log } = await capture(command, [...args, "--server", url, "--workspace", root]);
    // check and run fail with it, and test prints it as the reason of each case.
    const line = String.raw`The server answered 400 invalid: "Overlay \"tasks/a/task.ts\": not a module\n\u001b[31m\u009b"`;
    expect(command === testCommand ? log : error).toEqual(
      command === testCommand ? ["FAIL a one", "  " + line, "FAIL a two", "  " + line] : [line],
    );
  },
);
