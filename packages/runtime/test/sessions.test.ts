import { connect as tcpConnect } from "node:net";

import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message } from "@earendil-works/pi-ai";

import { connect } from "@quasit/client";
import { codes, Peer, VERSION } from "@quasit/protocol";

import { token, config, setup } from "./fixture.js";

test("authenticates before discovery, rejects incompatible versions and isolates sessions by socket", async () => {
  const { server, client } = await setup();
  const port = server.port;
  await expect(connect({ port, token: "wrong" })).rejects.toMatchObject({
    code: codes.unauthorized,
  });
  const peer = new Peer(tcpConnect(port, "127.0.0.1"), {});
  await expect(peer.call("workers/list", {})).rejects.toMatchObject({ code: codes.unauthorized });
  await peer.call("initialize", { version: VERSION, token });
  expect(await client.listWorkers()).toEqual([await client.describeWorker("general")]);
  expect(await client.listModels("general")).toEqual([{ id: config.model, reasoningEfforts: ["off"] }]);
  expect(server.stats().opened).toBe(0);
  await expect(client.createSession({ ...config, reasoningEffort: "high" })).rejects.toMatchObject({
    code: codes.unavailable,
  });
  const session = await client.createSession(config);
  await expect(
    peer.call("session/prompt", { sessionId: session.id, turnId: "test", prompt: "foreign" }),
  ).rejects.toMatchObject({ code: codes.closed });
  await peer.call("session/close", { sessionId: session.id });
  expect(server.stats().active).toBe(1);
  await session.close();
  await session.close();
  expect(server.stats().active).toBe(0);
});

test("an idle session expires and capacity is reused", async () => {
  const { client, server } = await setup({ idleMs: 30, maxSessions: 1 });
  const session = await client.createSession(config);
  await vi.waitFor(() => {
    expect(server.stats().expired).toBe(1);
  });
  await expect(session.prompt({ prompt: "expired" })).rejects.toMatchObject({ code: codes.closed });
  await (await client.createSession(config)).close();
});

test("a v1 client that omits includeUsage receives the original result shape", async () => {
  const { server, provider } = await setup();
  const peer = new Peer(tcpConnect(server.port, "127.0.0.1"), {});
  try {
    const { capabilities } = await peer.call("initialize", { version: VERSION, token });
    expect(capabilities).toContain("prompt-usage");
    const { sessionId } = await peer.call("session/new", { ...config, tools: [] });
    provider.setResponses([message("done")]);
    const reply = await peer.call("session/prompt", { sessionId, turnId: "old", prompt: "go" });
    expect(reply).toStrictEqual({ type: "text", text: "done" });
  } finally {
    peer.close();
  }
});
