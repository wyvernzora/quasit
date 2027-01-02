import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { expect, it } from "vitest";

import { ListingError } from "@quasit/connections";
import { mcpConnection, mcpConnectionWith } from "@quasit/driver-mcp";

import { connectMcp, openMcp, serveMcp } from "../mcp-server.js";
import { answer, serveRaw, type RawMessage } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
const handshake = ["initialize", "notifications/initialized"];

type Respond = (message: RawMessage, response: ServerResponse) => boolean;

/** A connection whose session is open, to a server that answers with `respond` from then on. */
async function opened(respond: Respond, driver = mcpConnection) {
  let isOpen = false;
  const tools = [{ name: "write", inputSchema: { type: "object" } }];
  const server = await serveRaw(tools, (message, response) => isOpen && respond(message, response));
  const { policy, close } = openMcp(server.url, undefined, driver);
  await policy.list(signal());
  isOpen = true;
  server.methods.length = 0;
  return { methods: server.methods, policy, close };
}

/** Knows no session but those that it opens from now on. */
function forgetting(): Respond {
  let isKnown = false;
  return ({ method }, response) => {
    isKnown ||= method === "initialize";
    if (!isKnown) {
      response.writeHead(404).end();
    }
    return !isKnown;
  };
}

it("asks a server that forgot the session for its tools over a new one, each message by leave of the host", async () => {
  const handed: string[] = [];
  const driver = mcpConnectionWith(({ method }) => void handed.push(method));
  const { methods, policy } = await opened(forgetting(), driver);
  await expect(policy.list(signal())).resolves.toHaveLength(1);
  expect(methods).toEqual(["tools/list", ...handshake, "tools/list"]);
  expect(handed).toEqual([...handshake, "tools/list", ...methods]);
});

it("does so too where whoever opened the session left before it was open", async () => {
  const controller = new AbortController();
  const forgets = forgetting();
  let isForgotten = false;
  const { methods, url } = await serveRaw([], (message, response) => {
    if (message.method === "notifications/initialized") {
      controller.abort();
    }
    return isForgotten && forgets(message, response);
  });
  const { policy, close } = openMcp(url);
  await expect(policy.list(controller.signal)).rejects.toThrow();
  // Until the answer to the last message of the handshake is there.
  await delay(50);
  isForgotten = true;
  await expect(policy.list(signal())).resolves.toEqual([]);
  await close();
  expect(methods).toEqual([...handshake, "tools/list", ...handshake, "tools/list"]);
});

/** Answers each message of `method`, or any message, with a 404. */
const absent = (method = ""): Respond => {
  return (message, response) => {
    const isAbsent = message.method.startsWith(method);
    if (isAbsent) {
      response.writeHead(404).end();
    }
    return isAbsent;
  };
};

it.each([
  ["has nothing at its address any more", absent(), new ListingError("no_answer"), ["tools/list", "initialize"]],
  ["forgets every session", absent("tools/"), expect.any(Error), ["tools/list", ...handshake, "tools/list"]],
])("fails a listing after its second try if the server %s", async (_, respond, failure, sent) => {
  const { methods, policy, close } = await opened(respond);
  const caught = await policy.list(signal()).catch((error: unknown) => error);
  await close();
  expect(caught).toEqual(failure);
  expect(methods).toEqual(sent);
});

it("fails a listing if the server is down", async () => {
  const { url, stop } = await serveMcp([]);
  const policy = connectMcp(url);
  await policy.list(signal());
  await stop();
  await expect(policy.list(signal())).rejects.toEqual(new ListingError("unreachable"));
});

it("does not ask again after an error answer, which leaves the session usable", async () => {
  const { methods, policy } = await opened(({ id }, response) => {
    const error = { code: -32603, message: "no tools now" };
    response.writeHead(200, { "content-type": "application/json" });
    return Boolean(response.end(JSON.stringify({ jsonrpc: "2.0", id, error })));
  });
  await expect(policy.list(signal())).rejects.toThrow("no tools now");
  expect(methods).toEqual(["tools/list"]);
});

it("keeps the session of a listing whose signal is aborted", async () => {
  const controller = new AbortController();
  let isLate = false;
  const { methods, policy } = await opened(({ method }) => {
    const isKept = method === "tools/list" && !isLate;
    if (isKept) {
      isLate = true;
      controller.abort();
    }
    return isKept;
  });
  await expect(policy.list(controller.signal)).rejects.toThrow();
  await expect(policy.list(signal())).resolves.toHaveLength(1);
  expect(methods).not.toContain("initialize");
});

it("does not ask again once the connection is closed", async () => {
  const asked = Promise.withResolvers<undefined>();
  const { methods, policy, close } = await opened(({ method, id }, response) => {
    asked.resolve(undefined);
    if (method !== "tools/list") {
      answer(response, id, {});
    }
    return true;
  });
  const listing = policy.list(signal()).catch((error: unknown) => error);
  await asked.promise;
  void close();
  await expect(listing).resolves.toBeInstanceOf(Error);
  // Long enough for a handshake to leave, which the close would end.
  await delay(50);
  await close();
  expect(methods).not.toContain("initialize");
});

it("does not ask again on a session that the listing opened itself or waited for", async () => {
  const { methods, url } = await serveRaw([], absent("tools/"));
  const { policy, close } = openMcp(url);
  await Promise.all([1, 2].map(() => expect(policy.list(signal())).rejects.toThrow()));
  await close();
  expect(methods).toEqual([...handshake, "tools/list", "tools/list"]);
});
