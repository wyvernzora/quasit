import { Server as NetServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import type { RunSummary } from "@quasit/core";
import { openServer } from "@quasit/server";

import { echo, fakeInference, serverWorkspace } from "../support/server-workspace.js";

const mocks = vi.hoisted(() => ({
  /** When set, the run store's `interruptUnfinished` waits for this first, which holds start-up open. */
  marking: undefined as Promise<unknown> | undefined,
}));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return {
    ...actual,
    inMemoryRunStore() {
      const store = actual.inMemoryRunStore();
      return {
        ...store,
        async interruptUnfinished(): Promise<readonly RunSummary[]> {
          await mocks.marking;
          return store.interruptUnfinished();
        },
      };
    },
  };
});

beforeEach(() => {
  mocks.marking = undefined;
});

/** The status, `Cache-Control` and body of one request to the health port. */
async function probe(port: number, method = "GET", path = "/healthz") {
  const response = await fetch(`http://127.0.0.1:${String(port)}${path}`, { method });
  return { status: response.status, cache: response.headers.get("cache-control"), body: await response.text() };
}

test("/healthz and /metrics answer 503 until start-up has completed, then 200", async () => {
  const marking = Promise.withResolvers<undefined>();
  mocks.marking = marking.promise;
  const listen = vi.spyOn(NetServer.prototype, "listen");
  onTestFinished(() => {
    listen.mockRestore();
  });
  const workspace = await serverWorkspace(echo);
  const fake = fakeInference();
  const opening = openServer({
    workspace,
    memory: true,
    env: {},
    healthPort: 0,
    inference: () => Promise.resolve(fake.driver),
  });
  const listening = () => (listen.mock.contexts as NetServer[]).find(server => server.listening);
  while (!listening()) {
    await sleep(5);
  }
  const { port } = listening()?.address() as { port: number };
  expect(await probe(port)).toEqual({ status: 503, cache: "no-store", body: "" });
  expect(await probe(port, "HEAD")).toEqual({ status: 503, cache: "no-store", body: "" });
  expect(await probe(port, "GET", "/metrics")).toEqual({ status: 503, cache: "no-store", body: "" });
  expect(await probe(port, "HEAD", "/metrics")).toEqual({ status: 503, cache: "no-store", body: "" });
  // Paths and methods are answered as after start-up, so only the readiness differs.
  expect((await probe(port, "GET", "/")).status).toBe(404);
  expect((await probe(port, "POST")).status).toBe(405);
  expect((await probe(port, "POST", "/metrics")).status).toBe(405);
  marking.resolve(undefined);
  const server = await opening;
  onTestFinished(() => server.close({ graceMs: 0 }));
  expect(server.healthPort).toBe(port);
  expect(await probe(port)).toEqual({ status: 200, cache: "no-store", body: "ok\n" });
  const metrics = await probe(port, "GET", "/metrics");
  expect([metrics.status, metrics.cache]).toEqual([200, "no-store"]);
  expect(metrics.body).toContain("# TYPE quasit_runs_total counter");
});
