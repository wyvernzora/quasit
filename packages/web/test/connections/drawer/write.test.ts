import { expect, test } from "vitest";

import type { Connection, Settings } from "@quasit/api";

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
