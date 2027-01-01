import { afterEach, expect, test, vi } from "vitest";

import { savedApi } from "../support/saved-api.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the tools are asked for again until those of each connection are known", async () => {
  vi.useFakeTimers();
  const states = ["unknown", "unknown", "listed", "listed"];
  savedApi({
    "/v2/tools": () => {
      return Response.json({ builtins: [], connections: [{ connectionId: "mail", state: states.shift(), tools: [] }] });
    },
  });
  const { askTools, tools } = await import("../../src/connections/tools.js");
  const asked = askTools();
  await vi.advanceTimersByTimeAsync(0);
  expect(tools.snapshot()).toMatchObject({ isAsking: true, value: { connections: [{ state: "unknown" }] } });
  await vi.runAllTimersAsync();
  await asked;
  expect(tools.snapshot()).toMatchObject({ isAsking: false, value: { connections: [{ state: "listed" }] } });
  expect(states).toEqual(["listed"]);
});
