import { expect, onTestFinished, test, vi } from "vitest";

import { headsOf, savedApi, workspaceOf } from "../support/saved-api.js";

test("how the automations stand is read again with the next poll once others are live, or until what passes is over", async () => {
  vi.useFakeTimers();
  const server = { liveId: "a1", code: "closed", reads: 0 };
  savedApi({
    "/v2/workspace": () => Response.json(workspaceOf({ liveId: server.liveId })),
    "/v2/automations/state": () => {
      server.reads += 1;
      const blockers = [{ code: server.code, kind: "automation", id: "w1" }];
      return Response.json({ activationId: headsOf(server).liveId, automations: [{ automationId: "w1", blockers }] });
    },
  });
  vi.stubGlobal("document", { visibilityState: "visible" });
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const { automationStates } = await import("../../src/notifications/automation-states.js");
  onTestFinished(automationStates.subscribe(() => undefined));
  const readsWithin = async (ms: number) => {
    const before = server.reads;
    await vi.advanceTimersByTimeAsync(ms);
    return server.reads - before;
  };
  await readsWithin(100);
  server.code = "unprepared_task";
  expect(await readsWithin(5_000)).toBe(1);
  server.code = "missing_secret";
  expect(await readsWithin(5_000)).toBe(1);
  expect(await readsWithin(20_000)).toBe(0);
  server.liveId = "a2";
  expect(await readsWithin(5_000)).toBe(1);
  expect(await readsWithin(20_000)).toBe(0);
});
