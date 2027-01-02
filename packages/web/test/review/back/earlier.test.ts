import { afterEach, expect, test, vi } from "vitest";

import { savedApi, workspaceOf } from "../../support/saved-api.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("counts the version over every page of what was live since, without the changes of settings", async () => {
  const made = (activationId: string, operation = "publication") => ({ activationId, operation });
  savedApi({
    "/v2/workspace": () => Response.json(workspaceOf({ liveId: "a4", codeSeq: "7" })),
    "/v2/activations": () =>
      Response.json({ activations: [made("a5"), made("a4"), made("s1", "operation")], next: "s1" }),
    "/v2/activations?after=s1": () => Response.json({ activations: [made("a3", "rollback"), made("a2")], next: "a2" }),
  });
  const { readEarlier } = await import("../../../src/review/back/earlier.js");
  expect(await readEarlier("a2")).toMatchObject({ activationId: "a2", version: "5" });
});
