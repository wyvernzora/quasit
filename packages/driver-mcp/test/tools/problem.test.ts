import type { ServerResponse } from "node:http";

import { expect, it } from "vitest";

import { ListingError } from "@quasit/connections";

import { connectMcp, serveMcp } from "../mcp-server.js";
import { secret, serve } from "../server.js";
import { serveRaw } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
/** Every answer repeats the key that it was sent. */
const replying = (status: number, type: string, body = secret) => {
  const reply = (response: ServerResponse) => response.writeHead(status, { "content-type": type }).end(body);
  return async () => (await serve((_, response) => void reply(response))).origin;
};
const refusingScope = async () => {
  const challenge = 'Bearer error="insufficient_scope", scope="tools"';
  const { origin } = await serve((_, response) => {
    response.writeHead(403, { "www-authenticate": challenge }).end(secret);
  });
  return origin;
};
const json = "application/json";
const rejection = JSON.stringify({ jsonrpc: "2.0", id: 0, error: { code: -32000, message: secret } });
const gone = async () => {
  const { url, stop } = await serveMcp([]);
  await stop();
  return url;
};

it.each([
  ["refuses the key", "refused", replying(401, json)],
  ["refuses the account", "refused", replying(403, "text/plain")],
  ["asks for a wider scope", "refused", refusingScope],
  ["has nothing at the address", "no_answer", replying(404, "text/html")],
  ["answers with a page", "no_answer", replying(200, "text/html")],
  ["answers with what is no JSON", "no_answer", replying(200, json)],
  ["answers with other JSON", "no_answer", replying(200, json, JSON.stringify({ secret }))],
  ["is down", "unreachable", gone],
])("tells of a server that %s: %s", async (_, problem, address) => {
  const failure: unknown = await connectMcp(await address())
    .list(signal())
    .catch((error: unknown) => error);
  expect(failure).toEqual(new ListingError(problem as ListingError["problem"]));
  expect(failure).toMatchObject({ problem });
});

it.each([
  ["fails", replying(500, "text/plain")],
  ["answers with an error of the protocol", replying(200, json, rejection)],
])("does not guess why of a server that %s", async (_, address) => {
  const listing = connectMcp(await address()).list(signal());
  await expect(listing).rejects.not.toBeInstanceOf(ListingError);
});

it("does not take a server that lost its session for none", async () => {
  const { url } = await serveRaw([], ({ method }, response) => {
    if (method === "tools/list") {
      response.writeHead(404).end();
    }
    return method === "tools/list";
  });
  await expect(connectMcp(url).list(signal())).rejects.not.toBeInstanceOf(ListingError);
});
