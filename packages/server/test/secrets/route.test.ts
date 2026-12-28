import { expect, test } from "vitest";

import { codes } from "@quasit/core";

import { apiServer, call } from "../support/api-workspace.js";

/** A made-up value, which no answer or log line may hold. */
const value = "Bearer made-up-route-4d1a";

const put = (port: number, name: string, body: unknown) => call(port, "PUT", "/secrets/" + name, JSON.stringify(body));
const listed = async (port: number) => (await call(port, "GET", "/secrets")).json;

test("a secret set through PUT is listed by name and time, never by value, and DELETE removes it", async () => {
  const { port, entries } = await apiServer();
  expect(await call(port, "GET", "/secrets")).toMatchObject({ status: 200, json: { enabled: true, secrets: [] } });
  const before = Date.now();
  const set = await put(port, "tickets-token", { value });
  expect([set.status, set.text]).toEqual([204, ""]);
  const got = await call(port, "GET", "/secrets");
  expect(got.json).toEqual({
    enabled: true,
    secrets: [{ name: "tickets-token", updatedAt: expect.any(Number) as number }],
  });
  const [secret] = (got.json as { secrets: [{ updatedAt: number }] }).secrets;
  expect(secret.updatedAt).toBeGreaterThanOrEqual(before);
  expect(Object.keys(secret).sort()).toEqual(["name", "updatedAt"]);
  expect((await put(port, "tickets-token", { value: value + "-2" })).status).toBe(204);
  expect((await call(port, "DELETE", "/secrets/tickets-token")).status).toBe(204);
  expect(await listed(port)).toEqual({ enabled: true, secrets: [] });
  expect(await call(port, "DELETE", "/secrets/tickets-token")).toMatchObject({ status: 204, text: "" });
  expect(entries.filter(entry => String(entry.msg).startsWith("secret"))).toEqual([
    { level: "info", msg: "secret set", name: "tickets-token" },
    { level: "info", msg: "secret set", name: "tickets-token" },
    { level: "info", msg: "secret deleted", name: "tickets-token" },
    { level: "info", msg: "secret deleted", name: "tickets-token" },
  ]);
  expect(got.text + JSON.stringify(entries)).not.toContain("made-up");
});

test("the list is sorted by name", async () => {
  const { port } = await apiServer();
  for (const name of ["b", "a_1", "B", "a-1", "0"]) {
    expect((await put(port, name, { value })).status).toBe(204);
  }
  const { secrets } = (await listed(port)) as { secrets: { name: string }[] };
  expect(secrets.map(secret => secret.name)).toEqual(["0", "B", "a-1", "a_1", "b"]);
});

test.each(["A", "z", "0", "_", "-", "Tickets_Token-2", "x".repeat(64)])("the name %j is taken", async name => {
  const { port } = await apiServer();
  expect((await put(port, name, { value })).status).toBe(204);
  expect(await listed(port)).toMatchObject({ secrets: [{ name }] });
});

const nameRule = 'path/name must match pattern "^[A-Za-z0-9_-]{1,64}$"';

test.each(["x".repeat(65), "a.b", "a%20b", "%C3%A4", "a~b", "a%2Fb", "a:b"])(
  "the name %j is refused by PUT and DELETE, quoting neither it nor the value",
  async name => {
    const { port, entries } = await apiServer();
    const answers = [await put(port, name, { value }), await call(port, "DELETE", "/secrets/" + name)];
    expect(answers.map(answer => [answer.status, answer.json])).toEqual([
      [400, { code: codes.invalid, message: nameRule }],
      [400, { code: codes.invalid, message: nameRule }],
    ]);
    expect(answers.map(answer => answer.text).join()).not.toContain("made-up");
    expect(await listed(port)).toEqual({ enabled: true, secrets: [] });
    expect(JSON.stringify(entries)).not.toContain("made-up");
    const refusal = { level: "error", msg: "secret refused", code: codes.invalid, reason: nameRule };
    expect(entries.filter(entry => entry.msg === "secret refused")).toEqual([refusal, refusal]);
  },
);

const valueRule = 'body/value must match pattern "^[\\x21-\\x7e](?:[\\x20-\\x7e]*[\\x21-\\x7e])?$"';

test.each([
  ["a body that is not JSON", "{", "body must be object"],
  ["an array", JSON.stringify([value]), "body must be object"],
  ["no value", "{}", "body must have required property 'value'"],
  ["a number", JSON.stringify({ value: 7 }), "body/value must be string"],
  ["null", JSON.stringify({ value: null }), "body/value must be string"],
  ["an empty value", JSON.stringify({ value: "" }), valueRule],
  ["a line break", JSON.stringify({ value: value + "\r\nX-Injected: made-up" }), valueRule],
  ["a tab", JSON.stringify({ value: value + "\tmade-up" }), valueRule],
  ["a leading space", JSON.stringify({ value: " " + value }), valueRule],
  ["a trailing space", JSON.stringify({ value: value + " " }), valueRule],
  ["a character beyond ASCII", JSON.stringify({ value: value + "é" }), valueRule],
  ["another key", JSON.stringify({ value, note: "made-up-note" }), "body must NOT have additional properties"],
])("a PUT with %s is refused, quoting no value", async (_, body, message) => {
  const { port, entries } = await apiServer();
  const refused = await call(port, "PUT", "/secrets/tickets-token", body);
  expect(refused.text + JSON.stringify(entries)).not.toContain("made-up");
  expect([refused.status, refused.json]).toEqual([400, { code: codes.invalid, message }]);
  expect(entries.filter(entry => entry.msg === "secret refused")).toEqual([
    { level: "error", msg: "secret refused", code: codes.invalid, reason: message },
  ]);
  expect(await listed(port)).toEqual({ enabled: true, secrets: [] });
});

test("a value with inner spaces and every visible ASCII character is taken", async () => {
  const { port } = await apiServer();
  const visible = Array.from({ length: 94 }, (_, i) => String.fromCharCode(0x21 + i)).join("");
  expect((await put(port, "token", { value: "made up " + visible })).status).toBe(204);
});

test("a PUT that is not JSON is refused as unsupported, and one over the size bound as too large", async () => {
  const { port } = await apiServer();
  const plain = await call(port, "PUT", "/secrets/token", JSON.stringify({ value }), { "content-type": "text/plain" });
  expect([plain.status, plain.json]).toEqual([415, { code: "unsupported_media_type" }]);
  const large = await put(port, "token", { value: "x".repeat(65536) });
  expect([large.status, large.json]).toEqual([413, { code: codes.limit }]);
  expect(await listed(port)).toEqual({ enabled: true, secrets: [] });
});

test("the secret paths answer other methods with the methods they allow", async () => {
  const { port } = await apiServer();
  const list = await call(port, "POST", "/secrets", "{}");
  expect([list.status, list.headers.allow]).toEqual([405, "GET, HEAD"]);
  const one = await call(port, "GET", "/secrets/token");
  expect([one.status, one.headers.allow]).toEqual([405, "PUT, DELETE"]);
});
