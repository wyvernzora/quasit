import { expect, it } from "vitest";

import { mcpSession } from "../../src/client/session.js";
import { serveRaw } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);

it("fails every call that waited for a handshake that the server failed", async () => {
  const { methods, url } = await serveRaw([], (_, response) => Boolean(response.writeHead(500).end()));
  const session = mcpSession(new URL(url), undefined, () => ({ check: () => Promise.resolve() }));
  const uses = [1, 2, 3].map(() => session.use(signal(), client => client.listTools()));
  const outcomes = await Promise.allSettled(uses);
  await session.close();
  expect(outcomes.map(({ status }) => status)).toEqual(["rejected", "rejected", "rejected"]);
  expect(methods).toEqual(["initialize"]);
});

// With no tick between them, the second call starts before the first fails, so it runs on the session.
it.each([1, 2, 3, 4, 5])(
  "connects again for a call that waited on a session another call retired, %i ticks apart",
  async ticks => {
    const server = await serveRaw([{ name: "ping", inputSchema: { type: "object" } }], () => false);
    const session = mcpSession(new URL(server.url), undefined);
    try {
      await session.use(signal(), client => client.listTools());
      const failing = session.use(signal(), () => Promise.reject(new Error("transport failed")));
      for (let tick = 0; tick < ticks; tick++) {
        await Promise.resolve();
      }
      const waiting = session.use(signal(), client => client.listTools());
      await expect(failing).rejects.toThrow("transport failed");
      await expect(waiting).resolves.toMatchObject({ tools: [{ name: "ping" }] });
      expect(server.methods.filter(method => method === "initialize")).toHaveLength(2);
    } finally {
      await session.close();
    }
  },
);
