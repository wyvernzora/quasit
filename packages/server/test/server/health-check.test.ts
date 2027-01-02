import { once } from "node:events";
import { Agent, request } from "node:http";
import { connect, type Socket } from "node:net";

import { Registry } from "@prometheus-io/client";
import { expect, onTestFinished, test, vi } from "vitest";

import type { InferenceDriver } from "@quasit/driver-inference";

import { inferenceMetrics } from "../../src/engine/inference-metrics.js";
import { healthCheck } from "../../src/server/health-check.js";
import { outside } from "../support/outside.js";

type MeasuredDriver = Parameters<typeof inferenceMetrics>[1];

/** A health check on a free port, which answers from now on unless told otherwise. It is closed when the test finishes. */
async function healthServer({ isOpen = true, driver = {} }: { isOpen?: boolean; driver?: MeasuredDriver } = {}) {
  const registry = new Registry();
  inferenceMetrics(registry, driver);
  const server = healthCheck(0, registry);
  await server.listen();
  onTestFinished(() => server.close());
  if (isOpen) {
    server.open();
  }
  return { server, port: server.port ?? 0 };
}

interface Answer {
  status: number | undefined;
  headers: Record<string, unknown>;
  body: string;
}

/** One request, over loopback unless another host is given, read to the end. */
function ask(port: number, method: string, path: string, agent?: Agent, host = "127.0.0.1") {
  return new Promise<Answer>((resolve, reject) => {
    const sent = request({ host, port, method, path, ...(agent && { agent }) }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (body += chunk));
      response.on("end", () => {
        resolve({ status: response.statusCode, headers: response.headers, body });
      });
    });
    sent.on("error", reject);
    sent.end();
  });
}

/** A raw loopback connection to the port, destroyed when the test finishes. */
async function raw(port: number) {
  const socket = connect(port, "127.0.0.1");
  // The server may reset a connection it drops. That is what these tests look for, not a failure.
  socket.on("error", () => undefined);
  onTestFinished(() => {
    socket.destroy();
  });
  await once(socket, "connect");
  return socket;
}

/** Settles with what the server sent once it ends the connection, or fails after a second. */
function ended(socket: Socket) {
  let text = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => (text += chunk));
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("The connection was still open after a second"));
    }, 1000);
    socket.on("close", () => {
      clearTimeout(timer);
      resolve(text);
    });
  });
}

test("GET and HEAD /healthz answer 200 with a constant body that is never cached", async () => {
  const { port } = await healthServer();
  const got = await ask(port, "GET", "/healthz");
  expect(got).toMatchObject({ status: 200, body: "ok\n" });
  expect(got.headers).toMatchObject({
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "content-length": "3",
  });
  const head = await ask(port, "HEAD", "/healthz");
  expect(head).toMatchObject({ status: 200, body: "" });
  expect(head.headers).toMatchObject({ "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
});

test.each(["/", "/healthz?verbose=1"])("GET %s answers 404", async path => {
  const { port } = await healthServer();
  const got = await ask(port, "GET", path);
  expect(got).toMatchObject({ status: 404, body: "" });
  expect(got.headers).toMatchObject({ "cache-control": "no-store", "content-length": "0" });
});

test.each(["POST", "OPTIONS"])("%s /healthz answers 405 and names the allowed methods", async method => {
  const { port } = await healthServer();
  const got = await ask(port, method, "/healthz");
  expect(got).toMatchObject({ status: 405, body: "" });
  expect(got.headers).toMatchObject({ allow: "GET, HEAD", "cache-control": "no-store", "content-length": "0" });
});

test("a request that sends a body is answered without reading it and its connection ends", async () => {
  const { port } = await healthServer();
  const socket = await raw(port);
  const text = ended(socket);
  socket.write("POST /healthz HTTP/1.1\r\nHost: probe\r\nContent-Length: 1048576\r\n\r\nsome of it");
  expect(await text).toMatch(/^HTTP\/1\.1 405 Method Not Allowed\r\n[^]*\r\nConnection: close\r\n/);
});

test.skipIf(outside === undefined)("the health check answers on an address that is not loopback", async () => {
  const { port } = await healthServer();
  expect(await ask(port, "GET", "/healthz", undefined, outside)).toMatchObject({ status: 200, body: "ok\n" });
});

test.each([
  ["GET", "200 OK"],
  ["POST", "405 Method Not Allowed"],
])("%s with Expect: 100-continue is answered without inviting the body", async (method, status) => {
  const { port } = await healthServer();
  const socket = await raw(port);
  const text = ended(socket);
  socket.write(`${method} /healthz HTTP/1.1\r\nHost: probe\r\nExpect: 100-continue\r\nContent-Length: 5\r\n\r\n`);
  const answer = await text;
  expect(answer).not.toContain("100 Continue");
  expect(answer).toMatch(new RegExp(`^HTTP/1\\.1 ${status}\r\n[^]*\r\nConnection: close\r\n`));
});

test("a request that declares a chunked body is answered without reading it and its connection ends", async () => {
  const { port } = await healthServer();
  const socket = await raw(port);
  const text = ended(socket);
  socket.write("POST /healthz HTTP/1.1\r\nHost: probe\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n");
  expect(await text).toMatch(/^HTTP\/1\.1 405 Method Not Allowed\r\n[^]*\r\nConnection: close\r\n/);
});

test("/healthz and /metrics answer 503 until start-up has completed, then 200", async () => {
  const { server, port } = await healthServer({ isOpen: false });
  const asked = async () => {
    const answers = [await ask(port, "GET", "/healthz"), await ask(port, "HEAD", "/metrics")];
    return answers.map(({ status }) => status);
  };
  expect(await asked()).toEqual([503, 503]);
  // Paths and methods are answered as after start-up, so only the readiness differs.
  expect((await ask(port, "GET", "/")).status).toBe(404);
  expect((await ask(port, "POST", "/metrics")).status).toBe(405);
  server.open();
  expect(await asked()).toEqual([200, 200]);
});

test("a scrape has the inference driver's figures of then, and 500 once it has none", async () => {
  const figures = { active: 2, waiting: 5, opened: 7, completed: 4, failed: 3, cancelled: 1, elapsedMs: 1500 };
  const stats = vi.fn(() => figures as ReturnType<InferenceDriver["stats"]>);
  const { port } = await healthServer({ driver: { stats } });
  const samples = async () =>
    (await ask(port, "GET", "/metrics")).body.split("\n").filter(line => line.startsWith("quasit_inference_"));
  expect(await samples()).toEqual([
    "quasit_inference_sessions_active 2",
    "quasit_inference_sessions_waiting 5",
    "quasit_inference_sessions_opened_total 7",
    "quasit_inference_prompts_completed_total 4",
    "quasit_inference_prompts_failed_total 3",
    "quasit_inference_prompts_cancelled_total 1",
    "quasit_inference_prompt_seconds_total 1.5",
  ]);
  figures.active = 0;
  expect(await samples()).toContain("quasit_inference_sessions_active 0");
  stats.mockImplementationOnce(() => {
    throw new Error("fake secret");
  });
  expect(await ask(port, "GET", "/metrics")).toMatchObject({ status: 500, body: "" });
  expect((await ask(port, "GET", "/metrics")).status).toBe(200);
});

test("an idle keep-alive connection, a silent one and a half-sent request do not delay close", async () => {
  const { server, port } = await healthServer();
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  onTestFinished(() => {
    agent.destroy();
  });
  expect(await ask(port, "GET", "/healthz", agent)).toMatchObject({ status: 200 });
  const [kept] = Object.values(agent.freeSockets).flat();
  if (!kept) {
    throw new Error("The agent kept no connection");
  }
  const silent = await raw(port);
  const partial = await raw(port);
  partial.write("GET /healthz HTTP/1.1\r\nHost: pro");
  const closes = [kept, silent, partial].map(ended);
  let closed = false;
  const closing = server.close().then(() => (closed = true));
  await Promise.all(closes);
  const late = new Promise((_, reject) => setTimeout(reject, 1000, new Error("close took over a second")));
  await Promise.race([closing, late]);
  expect(closed).toBe(true);
});

test("bytes after a request that closes its connection get no second response", async () => {
  const { port } = await healthServer();
  const socket = await raw(port);
  const text = ended(socket);
  socket.write("GET /healthz HTTP/1.1\r\nHost: probe\r\nConnection: close\r\n\r\nNOT A REQUEST LINE\r\n\r\n");
  const answer = await text;
  expect(answer.match(/^HTTP\/1\.1 \d{3}/gm)).toEqual(["HTTP/1.1 200"]);
  expect(answer.endsWith("\r\n\r\nok\n")).toBe(true);
});

test("a malformed request gets a 400 and the server keeps answering", async () => {
  const { port } = await healthServer();
  const socket = await raw(port);
  const text = ended(socket);
  socket.write("NOT A REQUEST LINE\r\n\r\n");
  // Node answers a request it cannot parse and closes that connection; `ended` fails if it stays open.
  expect(await text).toMatch(/^HTTP\/1\.1 400 Bad Request\r\n/);
  const reset = await raw(port);
  reset.resetAndDestroy();
  expect(await ask(port, "GET", "/healthz")).toMatchObject({ status: 200, body: "ok\n" });
});
