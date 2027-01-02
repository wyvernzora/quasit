import { onTestFinished, vi } from "vitest";

import type { SavedServerConfig } from "../../packages/server/dist/server/saved/config.js";
import { heldResponse } from "../../packages/server/test/support/api-document.js";
import { openedServer, ownDatabase } from "../../packages/server/test/support/server/saved.js";

type OpenedServer = Awaited<ReturnType<typeof openedServer>>;

interface OpenedConsole extends OpenedServer, Awaited<ReturnType<typeof ownDatabase>> {
  /** Close the server and open another one on the same database, which is asked from then on. */
  readonly restart: () => Promise<OpenedServer>;
}

/**
 * Open the server of saved tasks on a database of its own, and have the console's requests go to it in the process, each
 * answer held to the API document. Call it once, first in a test, and import the console's modules after it: they are
 * loaded afresh then. `via` sends what somebody else does, for the functions of `@quasit/api/internal`.
 */
export async function openedConsole(given?: Partial<SavedServerConfig>): Promise<OpenedConsole> {
  vi.resetModules();
  const own = await ownDatabase();
  const opened = await openedServer(own.url, given);
  let { server } = opened;
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    // The connections of the server ask others, by whole addresses.
    if (typeof input !== "string" || !input.startsWith("/")) {
      return fetch(input, init);
    }
    const asked = new Request("http://localhost" + input, init);
    return heldResponse(asked.method, input, await server.api.fetch(asked, "local"));
  });
  vi.stubGlobal("document", { visibilityState: "visible" });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    // The page is never closed, and its timers go on until the process of the test ends.
    vi.stubGlobal("document", { visibilityState: "hidden" });
  });
  const restart = async () => {
    await server.close();
    const next = await openedServer(own.url, given);
    ({ server } = next);
    return next;
  };
  return { ...opened, ...own, restart };
}
