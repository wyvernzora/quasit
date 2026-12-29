import { once } from "node:events";
import { request } from "node:http";
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";

import { apiServer, call, runs, settledRun } from "../support/api-workspace.js";
import { echo, withServer } from "../support/server-workspace.js";

/** The echo task under a byte ceiling of 64, so a body of a few hundred bytes is over it. */
const limited = withServer(echo, { limits: { maxBytes: 64 } });

/** Fail the test if anything, the adapter included, writes to the console. */
function quietConsole() {
  const spies = (["log", "info", "warn", "error"] as const).map(method => vi.spyOn(console, method));
  onTestFinished(() => {
    for (const spy of spies) {
      spy.mockRestore();
    }
  });
  return () => spies.flatMap(spy => spy.mock.calls);
}

test("a chunked upload past the byte limit is answered 413 or reset while it uploads, and starts no run", async () => {
  const { server, port } = await apiServer(limited);
  let writer: NodeJS.Timeout | undefined;
  const outcome = await new Promise<string>(resolve => {
    const headers = { "content-type": "application/json" };
    const sent = request({ host: "127.0.0.1", port, method: "POST", path: "/runs", headers }, response => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (text += chunk));
      response.on("end", () => {
        resolve(`${String(response.statusCode)} ${text}`);
      });
    });
    // A connection reset reaches a client that is still writing as one of these.
    sent.on("error", (error: NodeJS.ErrnoException) => {
      resolve(error.code === "ECONNRESET" || error.code === "EPIPE" ? "reset" : `error ${String(error.code)}`);
    });
    onTestFinished(() => {
      clearInterval(writer);
      sent.destroy();
    });
    // No Content-Length, so the body goes chunked, and it never ends: the client is still uploading.
    sent.write('{"task":"echo","input":{}}');
    writer = setInterval(() => sent.write(" ".repeat(100)), 5);
    setTimeout(() => {
      resolve("no answer");
    }, 2000);
  });
  clearInterval(writer);
  expect(["413 " + JSON.stringify({ code: "limit" }), "reset"]).toContain(outcome);
  expect(await runs(server)).toEqual([]);
});

test("malformed JSON is answered 400 invalid, not 500", async () => {
  const { server, port } = await apiServer();
  const got = await call(port, "POST", "/runs", '{"task": "echo", ');
  expect({ status: got.status, json: got.json }).toEqual({
    status: 400,
    json: { code: "invalid", message: "body must be object" },
  });
  expect(await runs(server)).toEqual([]);
});

test.each([
  ["Content-Length: 200\r\n", '{"task":"echo","input":{"a'],
  ["Transfer-Encoding: chunked\r\n", '10\r\n{"task":"echo","\r\n'],
])("a client that disconnects in the middle of an upload (%j) starts no run", async (framing, partial) => {
  const printed = quietConsole();
  const { server, port } = await apiServer();
  const socket = connect(port, "127.0.0.1");
  socket.on("error", () => undefined);
  await once(socket, "connect");
  const head = "POST /runs HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n" + framing + "\r\n";
  socket.write(head + partial);
  // Give the server time to start reading the body before the client goes away.
  await sleep(50);
  socket.destroy();
  await sleep(100);
  const next = await call(port, "GET", "/runs");
  expect({ status: next.status, json: next.json }).toEqual({ status: 200, json: { runs: [] } });
  expect(await runs(server)).toEqual([]);
  expect(printed()).toEqual([]);
});

/** `{"task":"echo","input":{}}` padded with spaces to `bytes` long. */
const padded = (bytes: number) => '{"task":"echo","input":{}}'.padEnd(bytes, " ");
const chunked = { "transfer-encoding": "chunked" };

test.each([
  ["under the byte limit", '{"task":"echo"}'],
  ["exactly at the byte limit", padded(64)],
])("a chunked body %s is answered 202 and its run succeeds", async (_, body) => {
  const { port } = await apiServer(limited);
  const got = await call(port, "POST", "/runs", body, chunked);
  expect({ status: got.status, json: got.json }).toEqual({
    status: 202,
    json: { runId: expect.any(String) as string },
  });
  const { runId } = got.json as { runId: string };
  expect((await settledRun(port, runId)).json).toMatchObject({ run: { runId, task: "echo", status: "succeeded" } });
});

test("a complete chunked body one byte over the limit is answered 413 and starts no run", async () => {
  const { server, port } = await apiServer(limited);
  const got = await call(port, "POST", "/runs", padded(65), chunked);
  expect({ status: got.status, json: got.json }).toEqual({ status: 413, json: { code: "limit" } });
  expect(await runs(server)).toEqual([]);
});

/** POST a large body with a Content-Length. A server that refuses it early may reset the connection mid-upload. */
function postLarge(port: number, body: string) {
  return new Promise<string>(resolve => {
    const headers = { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) };
    const sent = request({ host: "127.0.0.1", port, method: "POST", path: "/runs", headers }, response => {
      response.resume();
      response.on("end", () => {
        resolve(String(response.statusCode));
      });
    });
    sent.on("socket", socket => socket.on("error", () => undefined));
    sent.on("error", () => {
      resolve("reset");
    });
    sent.end(body);
  });
}

test.each([
  ["refused with 413 when the settings set no maxBytes", echo, ["413", "reset"]],
  ["admitted when the settings set a larger maxBytes", withServer(echo, { limits: { maxBytes: 4194304 } }), ["202"]],
])("a body over 1 MiB is %s", async (_, files, outcomes) => {
  const { server, port } = await apiServer(files);
  expect(outcomes).toContain(await postLarge(port, padded(1048577)));
  if (outcomes[0] === "413") {
    expect(await runs(server)).toEqual([]);
  }
});

test("the body limit follows the maxBytes the settings set, from the next request on", async () => {
  const { server, port } = await apiServer();
  const replace = async (version: number, maxBytes: number) => {
    const settings = { server: { limits: { maxBytes } } };
    expect((await call(port, "PUT", "/settings", JSON.stringify({ version, settings }))).status).toBe(200);
  };
  await replace(0, 4194304);
  expect(await postLarge(port, padded(1048577))).toBe("202");
  await replace(1, 64);
  expect((await call(port, "POST", "/runs", padded(65), chunked)).json).toEqual({ code: "limit" });
  expect(await runs(server)).toHaveLength(1);
});

test("a streamed fetch body is answered 202 and its run succeeds", async () => {
  const { port } = await apiServer();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"task":'));
      controller.enqueue(new TextEncoder().encode('"echo"}'));
      controller.close();
    },
  });
  const init = { method: "POST", headers: { "content-type": "application/json" }, body, duplex: "half" };
  const got = await fetch(`http://127.0.0.1:${String(port)}/runs`, init as RequestInit);
  const json = (await got.json()) as { runId: string };
  expect({ status: got.status, json }).toEqual({ status: 202, json: { runId: expect.any(String) as string } });
  expect((await settledRun(port, json.runId)).json).toMatchObject({ run: { status: "succeeded" } });
});

test("a body that is not valid UTF-8 is answered 400 invalid and starts no run", async () => {
  const { server, port } = await apiServer();
  const body = Buffer.concat([Buffer.from('{"task":"echo","input":{"a":"'), Buffer.from([0xff]), Buffer.from('"}}')]);
  const got = await call(port, "POST", "/runs", body);
  expect({ status: got.status, json: got.json }).toEqual({
    status: 400,
    json: { code: "invalid", message: "body must be object" },
  });
  expect(await runs(server)).toEqual([]);
});
