import { afterEach, expect, test, vi } from "vitest";

import { writeSettings } from "../../src/api/settings.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a write of the settings carries the secrets to set with the document", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({}));
  vi.stubGlobal("fetch", fetch);
  const body = { version: 1, settings: { workflows: [] }, secrets: { crm: "made-up" } };
  await writeSettings(body);
  expect(JSON.parse(fetch.mock.calls[0]?.[1]?.body as string)).toEqual(body);
});
