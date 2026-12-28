import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { checkCommand, checkUsage, checkWorkspace, ClientError, typesMarker } from "@quasit/client";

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

/** A server on 127.0.0.1 that answers every request but `GET /commit` with `handler`, recording what each asked for. */
async function stub(handler: (request: IncomingMessage, response: ServerResponse) => void) {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      asked.push(`${request.method ?? ""} ${request.url ?? ""} ${request.headers["content-type"] ?? ""} ${body}`);
      // The command first asks which commit the server runs; this one reads a working tree.
      if (request.url === "/commit") {
        response.writeHead(200, { "content-type": "application/json" }).end("{}");
      } else {
        handler(request, response);
      }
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
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, asked };
}

const answering = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  stub((_, response) => {
    response.writeHead(status, { "content-type": "application/json", ...headers });
    response.end(typeof body === "string" ? body : JSON.stringify(body));
  });

async function run(args: string[]) {
  const output = { log: vi.fn(), error: vi.fn() };
  const status = await checkCommand(args, output);
  return { status, log: output.log.mock.calls as string[][], error: output.error.mock.calls as string[][] };
}

test("a clean answer is printed without its types, after a POST of {} to /check, and exits 0", async () => {
  const answer = { ...clean, types: { "tasks/a/types.d.ts": "x" }, commit: "0a" };
  const { url, asked } = await answering(200, answer);
  // Without its types and references, which JSON leaves out once undefined.
  const printed = { ...answer, types: undefined, references: undefined };
  expect(await run(["--server", url])).toEqual({ status: 0, log: [[JSON.stringify(printed, null, 2)]], error: [] });
  expect(asked).toEqual(["GET /commit  ", "POST /check application/json {}"]);
});

test("an answer with diagnostics is printed, escaped for a terminal, and exits 1", async () => {
  const raw = "\u009b[31m‮";
  const diagnostic = { file: "tasks/a/task.ts", line: 1, column: 2, code: "TS2322", message: "bad" + raw };
  const answer = {
    ...clean,
    ok: false,
    diagnostics: [diagnostic],
    unverified: [{ file: "f", alias: "a", target: "t" }],
  };
  const { url } = await answering(200, answer);
  const { status, log, error } = await run(["--server", url]);
  expect({ status, error }).toEqual({ status: 1, error: [] });
  const printed = log[0]?.[0] ?? "";
  expect(printed).toContain("\\u009b[31m\\u202e");
  expect(JSON.parse(printed)).toEqual({ ...answer, types: undefined, references: undefined });
});

test("the bindings granted and never referenced are printed, the references are not, and it exits 0", async () => {
  const unreferenced = [{ file: "tasks/a/task.yaml", alias: "spare" }];
  const references = [{ file: "tasks/a/task.ts", alias: "used", line: 3, column: 16 }];
  const { url } = await answering(200, { ...clean, references, unreferenced });
  const { status, log, error } = await run(["--server", url]);
  expect({ status, error }).toEqual({ status: 0, error: [] });
  const printed = JSON.parse(log[0]?.[0] ?? "") as Record<string, unknown>;
  expect(printed).toEqual({ ok: true, diagnostics: [], unreachable: [], unusable: [], unverified: [], unreferenced });
});

/** Run the command, expecting one line on stderr, nothing on stdout and status 1. Resolves with that line. */
async function failing(args: string[]) {
  const { status, log, error } = await run(args);
  expect({ status, log, lines: error.length }).toEqual({ status: 1, log: [], lines: 1 });
  const line = error[0]?.[0] ?? "";
  expect(line).not.toContain("\n");
  return line;
}

test.each([[["--bogus"]], [["extra"]], [["--types"]], [["--server"]]])(
  "the arguments %j print the usage",
  async args => {
    const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
    expect(await failing(args)).toBe(checkUsage);
    expect(fetching).not.toHaveBeenCalled();
  },
);

test("it shares the URL rule, the codes and the redirect rule of list, and gives up at its deadline", async () => {
  const fetching = vi.spyOn(globalThis, "fetch");
  expect(await failing(["--server", "http://example.com:8081"])).toBe(
    "The server must be an http: URL on localhost or 127.0.0.1, with no user or password",
  );
  expect(fetching).not.toHaveBeenCalled();
  const timeout = await answering(504, { code: "timeout" });
  expect(await failing(["--server", timeout.url])).toBe("The server answered 504 timeout");
  const elsewhere = await answering(200, clean);
  const moved = await answering(302, "", { location: elsewhere.url + "/check" });
  expect(await failing(["--server", moved.url])).toBe("The server answered 302");
  expect(elsewhere.asked).toEqual([]);
  const silent = await stub(() => undefined);
  const failure: unknown = await checkWorkspace(silent.url, 500).catch((error: unknown) => error);
  expect(failure).toEqual(new ClientError(`No complete answer came from ${silent.url}`));
});

test.each([
  "[]",
  JSON.stringify({ ...clean, ok: "yes" }),
  JSON.stringify({ ...clean, diagnostics: [{ file: "a", code: "c" }] }),
  JSON.stringify({ ...clean, diagnostics: [{ file: "a", code: "c", message: "m", line: 0 }] }),
  JSON.stringify({ ...clean, unverified: [{ file: "a" }] }),
  JSON.stringify({ ...clean, references: undefined }),
  JSON.stringify({ ...clean, references: [{ file: "a", alias: "b", line: 1 }] }),
  JSON.stringify({ ...clean, references: [{ file: "a", alias: "b", line: 1, column: 0 }] }),
  JSON.stringify({ ...clean, unreferenced: undefined }),
  JSON.stringify({ ...clean, unreferenced: [{ file: "a" }] }),
  JSON.stringify({ ...clean, types: { a: 1 } }),
  JSON.stringify({ ...clean, commit: 1 }),
])("the answer %s is not a check", async body => {
  const { url } = await answering(200, body);
  expect(await failing(["--server", url])).toBe("The server's answer is not a check");
});

/** A checkout holding `files`, removed when the test ends. */
async function checkout(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "quasit-checkout-")));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

/** Every file under `root`, with its text. */
async function listing(root: string) {
  const found: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      found[join(entry.parentPath, entry.name).slice(root.length + 1)] = await readFile(
        join(entry.parentPath, entry.name),
        "utf8",
      );
    }
  }
  return found;
}

const tasks = { "tasks/a/task.ts": "a", "tasks/deep/b/task.ts": "b", "tasks/none/task.yaml": "y" };

test("--types writes exactly the declarations the answer holds, each at its path", async () => {
  const root = await checkout({ ...tasks, "tasks/a/types.d.ts": "old" });
  const types = { "tasks/a/types.d.ts": typesMarker + "\nA\n", "tasks/deep/b/types.d.ts": typesMarker + "\nB\n" };
  const { url } = await answering(200, { ...clean, types });
  expect((await run(["--server", url, "--types", root])).status).toBe(0);
  expect(await listing(root)).toEqual({ ...tasks, ...types });
});

test.each([
  ["a .. segment", "tasks/../tasks/a/types.d.ts"],
  ["an absolute path", "/tasks/a/types.d.ts"],
  ["a backslash", "tasks\\a\\types.d.ts"],
  ["a path outside tasks/", "other/a/types.d.ts"],
  ["a path under workflows/", "workflows/w/types.d.ts"],
  ["another file name", "tasks/a/task.ts"],
  ["no task directory", "tasks/types.d.ts"],
  ["a directory that does not exist", "tasks/missing/types.d.ts"],
  ["a directory without task.ts", "tasks/none/types.d.ts"],
  ["a directory that is a link out of the checkout", "tasks/link/types.d.ts"],
])("--types refuses %s before writing anything", async (_, path) => {
  const outside = await checkout({ "task.ts": "elsewhere" });
  const root = await checkout({ ...tasks, "workflows/w/task.ts": "w" });
  await symlink(outside, join(root, "tasks/link"));
  const types = { "tasks/a/types.d.ts": "first", [path]: "refused" };
  const { url } = await answering(200, { ...clean, types });
  const before = await listing(root);
  expect(await failing(["--server", url, "--types", root])).toMatch(
    new RegExp("^The server named " + JSON.stringify(path).replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")),
  );
  expect(await listing(root)).toEqual(before);
  expect(await listing(outside)).toEqual({ "task.ts": "elsewhere" });
});

test("--types removes a generated file the answer no longer holds and keeps a handwritten one", async () => {
  const stale = typesMarker + "\nold\n";
  const root = await checkout({
    ...tasks,
    "tasks/gone/task.ts": "g",
    "tasks/gone/types.d.ts": stale,
    "tasks/hand/types.d.ts": "// mine\n",
    "workflows/w/task.ts": "w",
    "workflows/w/types.d.ts": stale,
  });
  const failed = await answering(200, {
    ...clean,
    ok: false,
    diagnostics: [{ file: "tasks/x/task.yaml", code: "invalid", message: "m" }],
  });
  // A workspace that does not load reports no types, and nothing is removed for it.
  expect((await run(["--server", failed.url, "--types", root])).status).toBe(1);
  expect((await listing(root))["tasks/gone/types.d.ts"]).toBe(stale);
  const { url } = await answering(200, { ...clean, types: { "tasks/a/types.d.ts": typesMarker + "\n" } });
  expect((await run(["--server", url, "--types", root])).status).toBe(0);
  const after = await listing(root);
  expect(after).not.toHaveProperty(["tasks/gone/types.d.ts"]);
  expect(after["tasks/hand/types.d.ts"]).toBe("// mine\n");
  expect(after["workflows/w/types.d.ts"]).toBe(stale);
});

test("--types through a link to a directory inside the checkout writes the file and keeps it", async () => {
  const root = await checkout({ "src/tasks/a/task.ts": "a" });
  await symlink(join(root, "src/tasks"), join(root, "tasks"));
  const types = { "tasks/a/types.d.ts": typesMarker + "\nA\n" };
  const { url } = await answering(200, { ...clean, types });
  expect((await run(["--server", url, "--types", root])).status).toBe(0);
  expect(await listing(root)).toEqual({ "src/tasks/a/task.ts": "a", "src/tasks/a/types.d.ts": typesMarker + "\nA\n" });
});

test("--types removes nothing outside the checkout, whatever links lie inside it", async () => {
  const stale = typesMarker + "\nold\n";
  const outside = await checkout({ "x/task.ts": "x", "x/types.d.ts": stale, "types.d.ts": stale });
  // tasks/ itself links out of one checkout, and links below tasks/ lead out of the other.
  const linked = await checkout({ "other/task.ts": "o" });
  await symlink(outside, join(linked, "tasks"));
  const root = await checkout({ "tasks/w/task.ts": "w" });
  await symlink(join(outside, "x"), join(root, "tasks/x"));
  await symlink(join(outside, "types.d.ts"), join(root, "tasks/w/types.d.ts"));
  const before = await listing(outside);
  for (const at of [linked, root]) {
    for (const types of [{}, { "tasks/w/types.d.ts": typesMarker + "\nW\n" }]) {
      const { url } = await answering(200, { ...clean, types });
      await run(["--server", url, "--types", at]);
      expect(await listing(outside)).toEqual(before);
    }
  }
});
