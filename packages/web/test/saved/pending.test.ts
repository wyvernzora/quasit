import { expect, test, vi } from "vitest";

import { flush, isPending, pendingPlaces, setPending } from "../../src/saved/pending.js";
import { refusal, savedApi, workspaceOf } from "../support/saved-api.js";

test("saves all that is typed, and says when some of it is still not saved", async () => {
  const type = (place: string, whileSaving?: () => void) => {
    const takeBack = setPending(place, () => {
      whileSaving?.();
      takeBack();
      return Promise.resolve();
    });
  };
  setPending("t1", () => Promise.reject(new Error("refused")));
  type("t2");
  expect(await flush()).toBe(false);
  type("t1", () => {
    type("t1");
  });
  expect([await flush(), isPending(), pendingPlaces()]).toEqual([false, true, ["t1"]]);
  expect([await flush(), isPending()]).toEqual([true, false]);
});

test("once the Draft that a save changed cannot be read, the rest stays typed", async () => {
  const server = { draftId: "d1" };
  savedApi({
    "/v2/workspace": () => Response.json(workspaceOf({ draftId: server.draftId })),
    "/v2/workspace/read": () => refusal(503),
  });
  const page = await import("../../src/saved/pending.js");
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  const takeBack = page.setPending("t1", async () => {
    server.draftId = "d2";
    await refreshWorkspace();
    takeBack();
  });
  const save = vi.fn(() => Promise.resolve());
  page.setPending("t2", save);
  expect(await page.flush()).toBe(false);
  expect(await page.flush()).toBe(false);
  expect(save).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
