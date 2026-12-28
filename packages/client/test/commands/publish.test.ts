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
 * A server at `deployed` that publishes every push, and answers the request `refused` names, as `<method> <path>`, with
 * `refusal`, or never when it is undefined, calling `held` once it has the whole request. Every request is kept as
 * `<method> <path>`, and the body of each by it.
 */
async function pushServer(deployed: string, refused: string, refusal?: readonly [number, object], held?: () => void) {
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
      send(200, { commit: deployed, previous: deployed });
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

const publish = "POST /draft/publish";

test.each([
  [
    409,
    "stale",
    "the server deployed another commit after the changes were computed, so fetch it, move the checkout onto it, then try again",
  ],
  [
    409,
    "draft_dirty",
    "the server's draft has changes that are not published, so nothing was published: publish or revert them on the server first, then try again",
  ],
  [409, "workspace_busy", "a publish or a pull is under way on the server, so try again once it ends"],
  [409, "behind", "commits reached the branch that no pull has deployed, so pull on the server first"],
  [403, "publish_off", "start it with --publish to publish a checkout's changes"],
  [
    413,
    "limit",
    "the changes or the message are more than the server reads, or the server's check of the changes ran out of memory, which its log shows as check stopped",
  ],
  [503, "closed", "the server is shutting down, so try again once it runs"],
  [503, "unavailable", "the server could not read or write its store or its branch, so read its log, then try again"],
] as const)("a push answered %i %s prints the code and what it means", async (status, code, meaning) => {
  const { root, deployed } = await changedCheckout();
  const { url } = await pushServer(deployed, publish, [status, { code }]);
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  const line = `The server answered ${String(status)} ${code}: ${meaning}`;
  expect(got).toEqual({ status: 1, log: ["No case was found under tasks/"], error: [line] });
});

test("a publish that the commit or the gate refuses prints the code and the message, quoted", async () => {
  const { root, deployed } = await changedCheckout();
  const message = "Workflow w1: Unknown task at /settings/workflows/0/task\n\u001b[31m";
  const { url } = await pushServer(deployed, publish, [422, { code: "rejected", message }]);
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  const line = String.raw`The server answered 422 rejected: "Workflow w1: Unknown task at /settings/workflows/0/task\n\u001b[31m"`;
  expect(got.error).toEqual([line]);
  expect(got.status).toBe(1);
});

test("a publish whose answer does not arrive may still go through, which the line says", async () => {
  const { root, deployed } = await changedCheckout();
  const deadline = new AbortController();
  // The server never answers the publish, and its five minutes run out as soon as the server holds the whole request.
  const { url, requests } = await pushServer(deployed, publish, undefined, () => {
    deadline.abort();
  });
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => (ms === 300_000 ? deadline.signal : timeout(ms)));
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "x"]);
  const line = `No complete answer came from ${url}: the publish may still go through, so ask GET /commit before trying again`;
  expect(got.error).toEqual([line]);
  expect(requests).toEqual(["GET /commit", publish]);
});

test("a publish pushes the changes, the message and the commit they were computed against in one request", async () => {
  const { root, deployed } = await changedCheckout();
  const { url, requests, bodies } = await pushServer(deployed, "");
  const got = await capture(publishCommand, ["--server", url, "--workspace", root, "--message", "Say y\n"]);
  expect(got.status).toBe(0);
  expect(JSON.parse(got.log.at(-1) ?? "")).toEqual({ commit: deployed, previous: deployed });
  expect(requests).toEqual(["GET /commit", publish]);
  const overlay = { "tasks/a/task.yaml": "description: y\n" };
  expect(JSON.parse(bodies[publish] ?? "")).toEqual({ overlay, message: "Say y\n", base: deployed });
});

test.each([
  ["a commit that is no commit", { commit: "main" }],
  ["a previous commit that is no commit", { previous: "HEAD" }],
])("a publish answered with %s is not printed", async (_, changed) => {
  const { root, deployed } = await changedCheckout();
  const answer = { commit: deployed, previous: deployed, ...changed };
  const { url } = await pushServer(deployed, publish, [200, answer]);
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
])("the arguments %j print the usage line", async args => {
  const sent = vi.spyOn(globalThis, "fetch");
  expect(await capture(publishCommand, args)).toEqual({ status: 1, log: [], error: [publishUsage] });
  expect(sent).not.toHaveBeenCalled();
});
