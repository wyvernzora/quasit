import { afterEach, expect, test, vi } from "vitest";

import { sourceOf } from "../../src/run/sources.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the source of a task is asked for once at a time, also if somebody comes back to it meanwhile", async () => {
  const answers = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
  const fetch = vi.fn(() => answers[fetch.mock.calls.length - 1]?.promise);
  vi.stubGlobal("fetch", fetch);
  const source = sourceOf("r1", "t1");
  source.subscribe(() => undefined)();
  source.subscribe(() => undefined);
  expect(fetch).toHaveBeenCalledTimes(1);
  answers[0]?.resolve(Response.json({ code: "unavailable" }, { status: 503 }));
  await vi.waitFor(() => {
    expect(source.snapshot()).toHaveProperty("error");
  });
  source.read();
  answers[1]?.resolve(Response.json({ source: "export default 1;" }));
  await vi.waitFor(() => {
    expect(source.snapshot()).toEqual({ value: { source: "export default 1;" } });
  });
});
