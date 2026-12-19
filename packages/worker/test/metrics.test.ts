import { expect, test, vi } from "vitest";

import { codes, connect } from "@quasit/client";
import type { Runtime } from "@quasit/runtime";
import { listen } from "@quasit/worker";

const token = "test-token";
const runtime: Runtime = { models: [], open: vi.fn(), settle: () => Promise.resolve() };
const endpoint = (port: number | undefined) => "http://127.0.0.1:" + String(port) + "/metrics";

test("metrics are opt-in and the listener closes with the worker", async () => {
  const plain = await listen({ token, runtime });
  expect(plain.metricsPort).toBeUndefined();
  await plain.close();
  const server = await listen({ token, runtime, metrics: { port: 0 } });
  const url = endpoint(server.metricsPort);
  try {
    expect((await fetch(url + "/unknown")).status).toBe(404);
    expect((await fetch(url, { method: "POST" })).status).toBe(405);
    expect((await fetch(url)).status).toBe(200);
  } finally {
    await server.close();
  }
  await expect(fetch(url)).rejects.toThrow();
});

test("workers sharing a process have independent metrics and reject port conflicts", async () => {
  const options = { token, runtime, metrics: { port: 0 } };
  const first = await listen(options);
  const second = await listen(options);
  try {
    const port = first.metricsPort;
    if (!port) throw new Error("Missing metrics port");
    await expect(listen({ token, runtime, metrics: { port } })).rejects.toMatchObject({ code: "EADDRINUSE" });
    await expect(connect({ port: first.port, token: "wrong" })).rejects.toMatchObject({ code: codes.unauthorized });
    const read = async (url: string) => (await fetch(url)).text();
    expect(await read(endpoint(port))).toContain("quasit_worker_auth_failures_total 1\n");
    expect(await read(endpoint(second.metricsPort))).toContain("quasit_worker_auth_failures_total 0\n");
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test("a worker bind failure releases the metrics listener", async () => {
  const first = await listen({ token, runtime, metrics: { port: 0 } });
  const { port, metricsPort } = first;
  await first.close();
  if (!metricsPort) throw new Error("Missing metrics port");
  const blocker = await listen({ token, runtime, port });
  try {
    const options = { token, runtime, port, metrics: { port: metricsPort } };
    await expect(listen(options)).rejects.toMatchObject({ code: "EADDRINUSE" });
    const replacement = await listen({ ...options, port: 0 });
    await replacement.close();
  } finally {
    await blocker.close();
  }
});

test.each(["cancelled", "timeout"] as const)("records %s once and counts disposal failures", async outcome => {
  const entered = Promise.withResolvers<undefined>();
  const server = await listen({
    token,
    metrics: { port: 0 },
    runtime: {
      ...runtime,
      open: () =>
        Promise.resolve({
          prompt({ signal }) {
            entered.resolve(undefined);
            return new Promise((_, reject) => {
              signal.addEventListener("abort", () => {
                reject(new Error("aborted"));
              });
            });
          },
          dispose() {
            throw new Error("private-error");
          },
        }),
    },
  });
  try {
    const read = async () => (await fetch(endpoint(server.metricsPort))).text();
    const client = await connect({ port: server.port, token });
    const session = await client.createSession({
      worker: "general",
      model: "fake",
      timeoutMs: outcome === "timeout" ? 50 : 5000,
    });
    const job = expect(session.prompt({ prompt: "go" })).rejects.toMatchObject({ code: codes[outcome] });
    await entered.promise;
    if (outcome === "cancelled") {
      expect(await read()).toContain("quasit_active_sessions 1\n");
      await session.cancel();
    }
    await job;
    const after = await read();
    expect(after).toContain("quasit_active_sessions 0\n");
    expect(after).toContain("quasit_cleanup_failures_total 1\n");
    expect(after).not.toContain("private-error");
    expect(after).toContain('quasit_prompts_total{outcome="' + outcome + '"} 1\n');
    expect(after).toContain('quasit_prompt_duration_seconds_count{outcome="' + outcome + '"} 1\n');
    expect(after).toContain('quasit_prompts_total{outcome="error"} 0\n');
    expect(server.stats()).toMatchObject({ failed: 1, cancelled: 1, timeouts: outcome === "timeout" ? 1 : 0 });
  } finally {
    await server.close();
  }
});
