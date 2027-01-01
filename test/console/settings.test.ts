import { expect, test, vi } from "vitest";

import { openedConsole } from "./opened-console.js";

test("an open page can change the settings after a restart", { timeout: 60_000 }, async () => {
  const { restart } = await openedConsole();
  const { changeSettings } = await import("../../packages/web/src/saved/command.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  const stop = settings.subscribe(() => undefined);
  const shown = () => vi.waitFor(() => settings.snapshot().value ?? expect.fail("The settings are not read"), 10_000);
  const server = {
    op: "setServer",
    limits: {},
    captureConversation: false,
    maxSessions: 3,
    failureTaskId: null,
  } as const;
  const change = { intent: "configure" as const, changes: [server] };
  const before = await shown();

  await restart();
  const first = await changeSettings("server", before, change);
  expect(first).toMatchObject({
    state: "refused",
    error: { details: { failed: { precondition: "ownerGeneration" } } },
  });
  expect(await changeSettings("server", await shown(), change)).toMatchObject({ state: "completed" });
  stop();
});
