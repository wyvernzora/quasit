import { expect, it } from "vitest";

import { requestTool, secret, serve } from "./server.js";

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
    if (type) response.setHeader("content-type", type);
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
    if (request.url === "/old") response.writeHead(302, { location: "/elsewhere" }).end("moved");
    else response.end("followed");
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
  await expect(tool.execute({ method: "GET", path: "/", body: {} }, signal())).rejects.toThrow("takes no body");
  const headers = { authorization: "Bearer other" };
  await expect(tool.execute({ method: "GET", path: "/", headers }, signal())).rejects.toThrow("Invalid request");
  await expect(tool.execute({ method: "TRACE", path: "/" }, signal())).rejects.toThrow("Invalid request");
  expect(received).toEqual([]);
});

it("throws on a network failure", async () => {
  const { server, received, origin } = await serve();
  const tool = await requestTool(origin);
  server.close();
  await expect(tool.execute({ method: "GET", path: "/" }, signal())).rejects.toThrow(
    "Request failed for tickets-api/request",
  );
  expect(received).toEqual([]);
});
