import { afterEach, expect, test, vi } from "vitest";

import { headsOf, savedApi, workspaceOf } from "../support/saved-api.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a connection that failed only while the settings were read is not shown as failed for good", async () => {
  const server = { unbuilt: [{ connectionId: "c1", code: "unavailable" }], reads: 0 };
  savedApi({
    "/v2/workspace": () => Response.json(workspaceOf()),
    "/v2/settings": () => {
      server.reads += 1;
      return Response.json({
        heads: headsOf(),
        automations: [],
        installation: { isUnread: false, unbuilt: server.unbuilt },
      });
    },
  });
  const { settings } = await import("../../src/saved/settings.js");
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  const stop = settings.subscribe(() => undefined);
  const shown = (unbuilt: readonly object[]) =>
    vi.waitFor(() => {
      expect(settings.snapshot().value?.installation.unbuilt).toEqual(unbuilt);
    });
  await shown(server.unbuilt);
  server.unbuilt = [];
  await refreshWorkspace();
  await shown([]);
  await refreshWorkspace();
  expect(server.reads).toBe(2);
  stop();
});
