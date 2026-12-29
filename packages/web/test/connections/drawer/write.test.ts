import { expect, test } from "vitest";

import type { Connection, Settings } from "@quasit/api";

import { ApiError } from "../../../src/api/client.js";
import { refusal, refusedField } from "../../../src/connections/drawer/refusal.js";
import { entryBody, removalBody } from "../../../src/connections/drawer/write.js";
import type { SettingsAnswer } from "../../../src/settings/document.js";

const answer = (version: number, connections: Settings["connections"]): SettingsAnswer => ({
  version,
  settings: { workflows: [], connections, server: { maxSessions: 1 } },
  problems: [],
});
const mcp: Connection = { driver: "mcp", url: "u" };
const changed: Connection = { driver: "mcp", url: "elsewhere" };

test("the body sets the entry in its place or last, and removal keeps everything else", () => {
  const read = answer(3, { a: mcp, b: mcp });
  expect(entryBody(read, "a", changed)).toEqual({
    version: 3,
    settings: { workflows: [], connections: { a: changed, b: mcp }, server: { maxSessions: 1 } },
  });
  expect(Object.keys(entryBody(read, "c", mcp).settings.connections ?? {})).toEqual(["a", "b", "c"]);
  expect(entryBody(read, "a", changed, { s: "v" })).toEqual({ ...entryBody(read, "a", changed), secrets: { s: "v" } });
  expect(removalBody(read, "a")).toEqual({
    version: 3,
    settings: { workflows: [], connections: { b: mcp }, server: { maxSessions: 1 } },
  });
  const proto = entryBody(answer(1, {}), "__proto__", mcp);
  expect(JSON.stringify(proto.settings.connections)).toBe('{"__proto__":{"driver":"mcp","url":"u"}}');
  const odd = answer(
    1,
    JSON.parse(
      '{"__proto__":{"driver":"mcp","url":"u"},"constructor":{"driver":"mcp","url":"u"}}',
    ) as Settings["connections"],
  );
  expect(JSON.stringify(removalBody(odd, "constructor").settings.connections)).toBe(
    '{"__proto__":{"driver":"mcp","url":"u"}}',
  );
});

test("a 400 goes under the field its path names, or by the buttons when no field holds it", () => {
  const at = (path: string) => "Expected an http or https URL at /settings/connections/" + path;
  expect(refusedField(at("t/url"), "t")).toBe("url");
  expect(refusedField(at("t/baseUrl."), "t")).toBe("url");
  expect(refusedField(at("t/auth/header"), "t")).toBe("header");
  expect(refusedField(at("t/auth/secret"), "t")).toBe("secret");
  expect(refusedField(at("t/driver"), "t")).toBeUndefined();
  expect(refusedField(at("t-api/url"), "t")).toBeUndefined();
  expect(refusedField(at("t/constructor"), "t")).toBeUndefined();
  const invalid = (message: string) => new ApiError(400, "invalid", message);
  expect(refusal(invalid(at("t/url")), "t")).toEqual({ errors: { url: "The server refused this: " + at("t/url") } });
  expect(refusal(invalid(at("t")), "t")).toEqual({ refused: "The server refused this: " + at("t") });
  // Any other failed answer is said by its status and a code that looks like one, never by its message.
  expect(refusal(new ApiError(403, "forbidden", "No"), "t")).toEqual({ refused: "The server answered 403 forbidden." });
  expect(refusal(new ApiError(502, "<b>Bad</b>", "Gateway"), "t")).toEqual({ refused: "The server answered 502." });
  expect(refusal(new ApiError(400, "bad_json", at("t/url")), "t")).toEqual({
    refused: "The server answered 400 bad_json.",
  });
  expect(refusal(invalid("Expected a valid header value as each value at /secrets"), "t")).toEqual({
    errors: { secret: "The server refused the value: it must be visible ASCII characters and spaces between them." },
  });
  // A connection named secrets is not the write's secrets.
  expect(refusal(invalid(at("secrets/url")), "secrets")).toEqual({
    errors: { url: "The server refused this: " + at("secrets/url") },
  });
  expect(refusal(new ApiError(403, "secrets_off", "Off"), "t")).toEqual({
    errors: { secret: "The secret store is off: set QUASIT_ENCRYPTION_KEY to keep secrets" },
  });
});
