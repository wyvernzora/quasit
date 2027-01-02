import { afterEach, expect, test, vi } from "vitest";

import type { TaskChange } from "@quasit/api/internal";

import { savedApi } from "../support/saved-api.js";
import { savedTask } from "../support/saved-draft.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const changeOf = (version: string): TaskChange => ({
  ...{ activationId: "a" + version, activationSeq: version, activatedAt: 0, message: "", snapshotId: "s" + version },
  ...{ operation: "publication", versionId: version },
});

/** A task of three versions, of which the server lists two at a time. */
async function openedHistory() {
  savedApi({
    "/v2/tasks/t1/history": () => Response.json({ changes: [changeOf("3"), changeOf("2")], next: "a2" }),
    "/v2/tasks/t1/history?after=a2": () => Response.json({ changes: [changeOf("1")] }),
    "/v2/workspace/read": body => {
      const versionId = (JSON.parse(body) as { activationId: string }).activationId.slice(1);
      return Response.json({ tasks: [savedTask({ versionId, source: "source " + versionId })], cases: [] });
    },
  });
  return import("../../src/saved/history.js");
}

test("earlier changes follow those that were read, until there are none", async () => {
  const { readHistory } = await openedHistory();
  const newest = await readHistory("t1");
  expect(newest).toEqual({ changes: [changeOf("3"), changeOf("2")], next: "a2" });
  await expect(readHistory("t1", newest)).resolves.toEqual({ changes: ["3", "2", "1"].map(changeOf) });
});

test("the version before the last change that was read is read from the page after it", async () => {
  const { readBothVersions } = await openedHistory();
  await expect(readBothVersions("t1", changeOf("2"))).resolves.toMatchObject({
    ...{ before: { source: "source 1" }, after: { source: "source 2" } },
  });
});
