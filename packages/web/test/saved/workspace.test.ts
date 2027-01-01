import { afterEach, expect, test, vi } from "vitest";

import { savedApi, workspaceOf } from "../support/saved-api.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("an older answer replaces no newer one, and one of another epoch drops what was kept", async () => {
  const requests: PromiseWithResolvers<Response>[] = [];
  savedApi({
    "/v2/workspace": () => {
      const request = Promise.withResolvers<Response>();
      requests.push(request);
      return request.promise;
    },
  });
  const { onAnotherHistory, refreshWorkspace, workspace } = await import("../../src/saved/workspace.js");
  const drop = vi.fn();
  onAnotherHistory(drop);
  const reads = Array.from({ length: 6 }, refreshWorkspace);
  const shownAfter = async (request: number, answer: object) => {
    requests[request]?.resolve(Response.json(answer));
    await reads[request];
    return workspace.snapshot().value;
  };
  const tenth = workspaceOf({ visibleSeq: "10" }, { draftCheck: "pending" });
  expect(await shownAfter(2, tenth)).toEqual(tenth);
  expect(await shownAfter(3, workspaceOf({ visibleSeq: "9" }))).toEqual(tenth);
  expect(await shownAfter(1, workspaceOf({ visibleSeq: "10" }))).toEqual(tenth);
  expect(await shownAfter(0, workspaceOf({ restoreEpoch: "0", visibleSeq: "11" }))).toEqual(tenth);
  const checked = workspaceOf({ visibleSeq: "10" });
  expect(await shownAfter(4, checked)).toEqual(checked);
  expect(drop).not.toHaveBeenCalled();
  const restored = workspaceOf({ restoreEpoch: "2", visibleSeq: "3" });
  expect(await shownAfter(5, restored)).toEqual(restored);
  expect(drop).toHaveBeenCalledOnce();
});
