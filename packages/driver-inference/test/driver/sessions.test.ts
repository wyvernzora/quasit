import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";

import { config, setup } from "../support/fixture.js";

test("the host offers only configured models and reasoning levels", async () => {
  const { runtime, provider } = await setup();
  expect(runtime.models).toEqual([{ id: config.model, reasoningEfforts: ["off"] }]);
  await expect(runtime.createSession({ ...config, reasoningEffort: "high" })).rejects.toMatchObject({
    code: codes.unavailable,
  });
  expect(runtime.stats()).toMatchObject({ active: 0, opened: 0 });
  expect(provider.state.callCount).toBe(0);
});

test("an idle session expires and capacity is reused", async () => {
  const { runtime } = await setup({ idleMs: 30, maxSessions: 1 });
  const session = await runtime.createSession(config);
  await vi.waitFor(() => {
    expect(runtime.stats().expired).toBe(1);
  });
  await expect(session.prompt({ prompt: "expired" })).rejects.toMatchObject({ code: codes.closed });
  await (await runtime.createSession(config)).close();
});

test("pending opens reserve capacity and shutdown disposes them exactly once", async () => {
  const { runtime } = await setup({ maxSessions: 1 });
  const opening = runtime.createSession(config);
  const other = runtime.createSession(config);
  const closing = runtime.close();
  await expect(other).rejects.toMatchObject({ code: codes.closed });
  await expect(opening).rejects.toMatchObject({ code: codes.closed });
  await Promise.all([closing, runtime.close()]);
  expect(runtime.stats()).toMatchObject({ active: 0, opened: 1, closed: 1 });
  await expect(runtime.createSession(config)).rejects.toMatchObject({ code: codes.closed });
});

test("isolated runtimes own independent sessions and counters", async () => {
  const a = await setup();
  const b = await setup();
  const session = await b.runtime.createSession(config);
  await a.runtime.close();
  expect(b.runtime.stats().active).toBe(1);
  await Promise.all([session.close(), session.close()]);
  expect(b.runtime.stats()).toMatchObject({ active: 0, closed: 1 });
  expect(a.runtime.stats().closed).toBe(0);
});
