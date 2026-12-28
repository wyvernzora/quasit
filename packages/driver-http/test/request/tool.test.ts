import { expect, it } from "vitest";

import { ToolError } from "@quasit/core";

import { requestTool, secret, serve } from "../support/server.js";

const signal = () => AbortSignal.timeout(5000);

it("attaches the secret header and sends a GET with its query as given", async () => {
  const { received, origin } = await serve();
  const tool = await requestTool(origin + "/api");
  const query = { q: "late parcel", tag: "a&b=c" };
  await tool.execute({ method: "GET", path: "/tickets/7", query }, signal());
  expect(received).toMatchObject([{ method: "GET", url: "/api/tickets/7?q=late+parcel&tag=a%26b%3Dc", body: "" }]);
  expect(received[0]?.headers.authorization).toBe(secret);
  expect(received[0]?.headers).not.toHaveProperty("content-type");
});

it("sends a POST with its JSON body", async () => {
  const { received, origin } = await serve();
  const tool = await requestTool(origin);
  const body = { title: "Where is my parcel?", tags: ["order"], priority: null };
  await tool.execute({ method: "POST", path: "/tickets", body }, signal());
  expect(received).toMatchObject([
    { method: "POST", url: "/tickets", headers: { "content-type": "application/json" } },
  ]);
  expect(JSON.parse(received[0]?.body ?? "")).toEqual(body);
});

it.each([
  ["a JSON body as json", "application/json; charset=utf-8", '{"id":7,"open":true}', { json: { id: 7, open: true } }],
  ["a +json body as json", "application/problem+json", '"gone"', { json: "gone" }],
  ["a text body as text", "text/plain", "pong", { text: "pong" }],
  ["an undeclared body as text", undefined, '{"id":7}', { text: '{"id":7}' }],
  ["malformed JSON as text", "application/json", "{oops", { text: "{oops" }],
  ["an empty JSON response as empty text", "application/json", "", { text: "" }],
])("returns %s", async (_, type, payload, expected) => {
  const { origin } = await serve((_, response) => {
    if (type) {
      response.setHeader("content-type", type);
    }
    response.end(payload);
  });
  const tool = await requestTool(origin);
  await expect(tool.execute({ method: "GET", path: "/" }, signal())).resolves.toStrictEqual({
    status: 200,
    ...expected,
  });
});

it("returns a 404 as a result", async () => {
  const { origin } = await serve((_, response) => {
    response.writeHead(404, { "content-type": "application/json" }).end('{"error":"missing"}');
  });
  const tool = await requestTool(origin);
  const result = await tool.execute({ method: "DELETE", path: "/tickets/8" }, signal());
  expect(result).toStrictEqual({ status: 404, json: { error: "missing" } });
});

it("returns a redirect without requesting its target", async () => {
  const { received, origin } = await serve((request, response) => {
    if (request.url === "/old") {
      response.writeHead(302, { location: "/elsewhere" }).end("moved");
    } else {
      response.end("followed");
    }
  });
  const tool = await requestTool(origin);
  await expect(tool.execute({ method: "GET", path: "/old" }, signal())).resolves.toStrictEqual({
    status: 302,
    text: "moved",
  });
  expect(received.map(request => request.url)).toEqual(["/old"]);
});

it("rejects a body on a GET and a header in the input before the network", async () => {
  const { received, origin } = await serve();
  const tool = await requestTool(origin);
  for (const method of ["GET", "HEAD"]) {
    await expect(tool.execute({ method, path: "/", body: {} }, signal())).rejects.toThrow(
      new ToolError(method + " takes no body. Send its data in the query."),
    );
  }
  const headers = { authorization: "Bearer other" };
  await expect(tool.execute({ method: "GET", path: "/", headers }, signal())).rejects.toThrow("Invalid request");
  await expect(tool.execute({ method: "TRACE", path: "/" }, signal())).rejects.toThrow("Invalid request");
  expect(received).toEqual([]);
});

it("throws on a network failure without reporting it to the caller", async () => {
  const { server, received, origin } = await serve();
  const tool = await requestTool(origin);
  server.close();
  const failure = tool.execute({ method: "GET", path: "/" }, signal());
  await expect(failure).rejects.toThrow("Request failed for tickets-api/request");
  await expect(failure).rejects.not.toBeInstanceOf(ToolError);
  expect(received).toEqual([]);
});

it("throws on a broken response body without reporting it to the caller", async () => {
  const { origin } = await serve((_, response) => {
    // Complete headers, then a chunk size that is not hexadecimal.
    response.socket?.end("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n");
  });
  const tool = await requestTool(origin);
  const failure = tool.execute({ method: "GET", path: "/" }, signal());
  await expect(failure).rejects.toThrow("Response failed for tickets-api/request");
  await expect(failure).rejects.not.toBeInstanceOf(ToolError);
});
