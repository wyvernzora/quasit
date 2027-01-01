import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as delay } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import type { HandedRequest } from "@quasit/connections";
import { httpConnectionWith } from "@quasit/driver-http";

import { connectHttp, serve } from "../support/server.js";

// One connection for each origin, so that a call has to queue for the connection of another.
vi.mock(import("@quasit/connections"), async original => {
  const actual = await original();
  return { ...actual, waitingSender: () => actual.waitingSender(1), requestSender: () => actual.waitingSender(1) };
});

it("waits for its host before each of two calls at once, and sends only the one that it allows", async () => {
  let connections = 0;
  const { server, received, origin } = await serve();
  server.on("connection", () => connections++);
  const calls = new AsyncLocalStorage<string>();
  const checked: [HandedRequest, string | undefined, number][] = [];
  const handed: [HandedRequest, string | undefined][] = [];
  const http = httpConnectionWith(
    request => void handed.push([request, calls.getStore()]),
    async request => {
      checked.push([request, calls.getStore(), received.length]);
      await delay(50);
      if (calls.getStore() === "refused") {
        throw new Error("the host's own reason");
      }
    },
  );
  const { tool, close } = await connectHttp(origin, http);
  const { signal } = new AbortController();
  const call = (name: string) =>
    calls.run(name, () => tool.execute({ method: "POST", path: "/" + name }, signal).catch((error: unknown) => error));
  const outcomes = await Promise.all(["refused", "allowed"].map(call));
  await close();
  expect(outcomes).toStrictEqual([new Error("Request failed for tickets-api/request"), { status: 200, text: "" }]);
  const request = { connection: "tickets-api", method: "POST" };
  expect(checked).toEqual([
    [request, "refused", 0],
    [request, "allowed", 0],
  ]);
  expect(checked[0]?.[0]).not.toBe(checked[1]?.[0]);
  expect(handed).toEqual([[request, "allowed"]]);
  expect(handed[0]?.[0]).toBe(checked[1]?.[0]);
  expect(received.map(({ url }) => url)).toEqual(["/allowed"]);
  // The refused call gave its connection up, and the one that waited for it took another.
  expect(connections).toBe(2);
});
