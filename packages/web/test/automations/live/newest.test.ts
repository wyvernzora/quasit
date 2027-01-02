import { afterEach, expect, test, vi } from "vitest";

import { savedApi } from "../../support/saved-api.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test.each([
  ["the run of a later page", [{ status: "queued", createdAt: 5 }], { status: "queued", startedAt: 5 }],
  ["nothing once the last page is empty", [], null],
])("after an empty page the newest run is %s", async (_, runs, newest) => {
  savedApi({
    "/v2/runs?automation=w1&limit=1": () => Response.json({ runs: [], next: "more" }),
    "/v2/runs?automation=w1&limit=1&after=more": () => Response.json({ runs }),
  });
  const { newestRun } = await import("../../../src/automations/live/newest.js");
  expect(await newestRun({ automation: "w1" })).toEqual(newest);
});
