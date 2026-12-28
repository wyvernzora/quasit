import { once } from "node:events";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { publishCommand, publishUsage } from "@quasit/client";

import { commit, init, scratch } from "../../../../test/git-fixture.js";
import { capture } from "../support/run-stub.js";

afterEach(() => {
  vi.restoreAllMocks();
});

/** A checkout whose commit the server runs, with a changed task file since. */
async function changedCheckout() {
  const root = join(await realpath(await scratch()), "checkout");
  init(root);
  await mkdir(join(root, "tasks/a"), { recursive: true });
  await writeFile(join(root, "tasks/a/task.yaml"), "description: x\n");
  const deployed = commit(root);
  await writeFile(join(root, "tasks/a/task.yaml"), "description: y\n");
  return { root, deployed };
}

/**
 * A server at `deployed` that holds no draft and stores every one, and answers the request `refused` names, as
 * `<method> <path>`, with `refusal`, or never when it is undefined, calling `held` once it has the whole request. Every
 * request is kept as `<method> <path>`, and the body of each by it.
 */
async function draftServer(deployed: string, refused: string, refusal?: readonly [number, object], held?: () => void) {
  const requests: string[] = [];
  const bodies: Record<string, string> = {};
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      const asked = `${String(request.method)} ${String(request.url)}`;
      requests.push(asked);
      bodies[asked] = text;
      const send = (status: number, body: unknown) =>
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (asked === refused) {
        if (refusal) {
          send(...refusal);
        } else {
          held?.();
        }
        return;
      }
      if (asked === "GET /commit") {
        return void send(200, { commit: deployed });
      }
      if (request.method === "GET") {
        return void send(404, { code: "not_found" });
      }
      if (request.method === "PUT") {
        return void send(200, { name: "checkout", version: 7, base: deployed });
      }
      send(200, { commit: deployed, previous: deployed, draft: "checkout" });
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
  return { url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, requests, bodies };
}

const publish = "POST /drafts/checkout/publish";
const put = "PUT /drafts/checkout";
const read = "GET /drafts/checkout";

test.each([
  [
    publish,
    409,
    "stale",
    "the server deployed another commit after the draft was written, so fetch it, move the checkout onto it, then try again",
  ],
  [publish, 409, "conflict", "another writer changed the draft meanwhile, so try again"],
  [put, 409, "conflict", "another writer changed the draft meanwhile, so try again"],
  [
    read,
    503,
    "unavailable",
    "the server could not read or write its store or its branch, so read its log, then try again",
  ],
  [publish, 404, "not_found", "another writer removed the draft meanwhile, so try again"],
  [publish, 409, "behind", "commits reached the branch that no pull has deployed, so pull on the server first"],
  [publish, 403, "publish_off", "start it with --publish to publish a checkout's changes"],
  [
    put,
    413,
    "limit",
    "the changes are more than the server reads, or it already keeps 64 drafts, so delete a draft it no longer needs or send less",
  ],
  [
    publish,
    413,
    "limit",
    "the message is more than the server reads, or the server's check of the changes ran out of memory, which its log shows as check stopped",
  ],
  [publish, 503, "closed", "the server is shutting down, so try again once it runs"],
  [
    publish,
    503,
    "unavailable",
    "the server could not read or write its store or its branch, so read its log, then try again",
  ],
] as const)("%s answered %i %s prints the code and what it means", async (refused, status, code, meaning) => {
  const { root, deployed } = await changedCheckout();
  const { url } = await draftServer(deployed, refused, [status, { code }]);
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  const line = `The server answered ${String(status)} ${code}: ${meaning}`;
  expect(got).toEqual({ status: 1, log: ["No case was found under tasks/"], error: [line] });
});

test("a draft that exists is replaced in one write over the version the server holds", async () => {
  const { root, deployed } = await changedCheckout();
  const { url, requests, bodies } = await draftServer(deployed, read, [200, { name: "checkout", version: 5 }]);
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  expect(got.status).toBe(0);
  expect(requests).toEqual(["GET /commit", read, put, publish]);
  expect(JSON.parse(bodies[put] ?? "")).toMatchObject({ version: 5, base: deployed });
});

test("a write refused as stale names the commit the changes were computed against and publishes nothing", async () => {
  const { root, deployed } = await changedCheckout();
  const { url, requests } = await draftServer(deployed, put, [409, { code: "stale" }]);
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  const line = `The server moved from ${deployed.slice(0, 12)} while the changes were sent, so nothing was published: fetch its commit, move the checkout onto it, then try again`;
  expect(got).toEqual({ status: 1, log: ["No case was found under tasks/"], error: [line] });
  expect(requests).toEqual(["GET /commit", read, put]);
});

test("a publish refused as stale with paths names them", async () => {
  const { root, deployed } = await changedCheckout();
  const paths = ["tasks/a/task.yaml", "tasks/b/task.ts"];
  const { url } = await draftServer(deployed, publish, [409, { code: "stale", paths }]);
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  const line =
    "The server answered 409 stale: these files changed in the commit the server deployed meanwhile: " +
    '"tasks/a/task.yaml", "tasks/b/task.ts"; fetch it, move the checkout onto it, then try again';
  expect(got).toEqual({ status: 1, log: ["No case was found under tasks/"], error: [line] });
});

test("a publish refused as stale quotes each path, so no control character in one reaches the terminal", async () => {
  const { root, deployed } = await changedCheckout();
  const paths = ["tasks/a\u001b[31m/task.yaml", "tasks/b\u0007\n/task.ts"];
  const { url } = await draftServer(deployed, publish, [409, { code: "stale", paths }]);
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  const line =
    "The server answered 409 stale: these files changed in the commit the server deployed meanwhile: " +
    String.raw`"tasks/a\u001b[31m/task.yaml", "tasks/b\u0007\n/task.ts"; fetch it, move the checkout onto it, then try again`;
  expect(got.error).toEqual([line]);
  for (const control of ["\u0007", "\u001b", "\n"]) {
    expect(got.error.join("")).not.toContain(control);
  }
});

test("a publish that the commit or the gate refuses prints the code and the message, quoted", async () => {
  const { root, deployed } = await changedCheckout();
  const message = "Workflow w1: Unknown task at /settings/workflows/0/task\n\u001b[31m";
  const { url } = await draftServer(deployed, publish, [422, { code: "rejected", message }]);
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  const line = String.raw`The server answered 422 rejected: "Workflow w1: Unknown task at /settings/workflows/0/task\n\u001b[31m"`;
  expect(got.error).toEqual([line]);
  expect(got.status).toBe(1);
});

test("a publish whose answer does not arrive may still go through, which the line says", async () => {
  const { root, deployed } = await changedCheckout();
  const deadline = new AbortController();
  // The server never answers the publish, and its five minutes run out as soon as the server holds the whole request.
  const { url, requests } = await draftServer(deployed, publish, undefined, () => {
    deadline.abort();
  });
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => (ms === 300_000 ? deadline.signal : timeout(ms)));
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  const line = `No complete answer came from ${url}: the publish may still go through, so ask GET /commit before trying again`;
  expect(got.error).toEqual([line]);
  expect(requests).toEqual(["GET /commit", read, put, publish]);
});

test("a publish sends the draft over the version it was given and prints the answer", async () => {
  const { root, deployed } = await changedCheckout();
  const { url, requests, bodies } = await draftServer(deployed, "");
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "Say y\n"]);
  expect(got.status).toBe(0);
  expect(JSON.parse(got.log.at(-1) ?? "")).toEqual({ commit: deployed, previous: deployed, draft: "checkout" });
  expect(requests).toEqual(["GET /commit", read, put, publish]);
  const overlay = { "tasks/a/task.yaml": "description: y\n" };
  expect(JSON.parse(bodies[put] ?? "")).toEqual({ version: 0, overlay, base: deployed });
  expect(JSON.parse(bodies[publish] ?? "")).toEqual({ version: 7, message: "Say y\n", base: deployed });
});

const stored = (changed: object) => ({ name: "checkout", version: 7, base: "", ...changed });

test.each([
  ["a base that is no commit", stored({ base: "main" })],
  ["version 0", stored({ version: 0 })],
  ["a negative version", stored({ version: -3 })],
  ["a fractional version", stored({ version: 1.5 })],
])("a stored draft answered with %s is refused before it is published", async (_, answer) => {
  const { root, deployed } = await changedCheckout();
  const body = { ...answer, base: answer.base || deployed };
  const { url, requests } = await draftServer(deployed, put, [200, body]);
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  expect(got).toMatchObject({ status: 1, error: ["The server's answer is not a stored draft"] });
  expect(requests).not.toContain(publish);
});

test.each([
  ["a commit that is no commit", { commit: "main" }],
  ["a previous commit that is no commit", { previous: "HEAD" }],
  ["a draft that is no name", { draft: 7 }],
])("a publish answered with %s is not printed", async (_, changed) => {
  const { root, deployed } = await changedCheckout();
  const answer = { commit: deployed, previous: deployed, draft: "checkout", ...changed };
  const { url } = await draftServer(deployed, publish, [200, answer]);
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  expect(got).toEqual({
    status: 1,
    log: ["No case was found under tasks/"],
    error: ["The server's answer is not a publish"],
  });
});

test.each([
  [[]],
  [["--server", "http://127.0.0.1:9"]],
  [["--message", "x", "--bogus"]],
  [["--message", "x", "extra"]],
  [["--message"]],
  [["--message", "x", "--draft"]],
])("the arguments %j print the usage line", async args => {
  const sent = vi.spyOn(globalThis, "fetch");
  expect(await capture(publishCommand, args)).toEqual({ status: 1, log: [], error: [publishUsage] });
  expect(sent).not.toHaveBeenCalled();
});
