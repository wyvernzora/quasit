import { once } from "node:events";
import { createServer } from "node:net";

import { expect, onTestFinished, test } from "vitest";

import { connect } from "../src/index.js";

test.each([false, true])("aborting setup closes a stalled socket (TLS %s)", async tls => {
  const controller = new AbortController();
  const closed = Promise.withResolvers<undefined>();
  const server = createServer(socket => {
    // Leave the TLS handshake or the initialize request unanswered.
    socket.once("data", () => {
      controller.abort();
    });
    socket.on("close", () => {
      closed.resolve(undefined);
    });
  });
  onTestFinished(() => {
    server.close();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  const settings = { port: address.port, token: "test", signal: controller.signal, ...(tls && { tls: {} }) };
  await expect(connect(settings)).rejects.toThrow();
  expect(controller.signal.aborted).toBe(true);
  await closed.promise;
  await expect(connect(settings)).rejects.toThrow(/aborted/i);
});
