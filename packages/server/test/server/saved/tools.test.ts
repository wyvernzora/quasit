import { expect, it, vi } from "vitest";

import { listTools } from "@quasit/api/internal";

import { serveMcp } from "../../../../driver-mcp/test/mcp-server.js";
import { changed } from "../../support/saved/commands.js";
import { mailServer } from "../../support/saved/run-host.js";
import { openedServer, ownDatabase } from "../../support/server/saved.js";

vi.setConfig({ testTimeout: 60_000 });

const schema = { type: "object" } as const;
const noteTool = (name: string, annotations?: object) => ({
  definition: { name, description: `To ${name}`, inputSchema: schema, outputSchema: schema, annotations },
  call: () => ({ content: [], structuredContent: {} }),
});
const connectionTo = (name: string, address: string) => ({
  ...{ op: "setConnection", name, driver: "mcp", address, auth: null, tools: [] },
});
const given = expect.objectContaining(schema) as object;
const told = (name: string, description: string, readOnly: boolean) => ({
  ...{ name, description, readOnly, input: given, output: given },
});

it("lists its own tools and those of each connection, as far as the server of that can be asked", async () => {
  const { via } = await openedServer((await ownDatabase()).url);
  const mail = await mailServer();
  const notes = await serveMcp([noteTool("write"), noteTool("read", { readOnlyHint: true })]);
  const gone = await serveMcp([]);
  await gone.stop();
  const settings = [connectionTo("mail", mail.url), connectionTo("notes", notes.url), connectionTo("gone", gone.url)];
  const [mailId = "", notesId = "", goneId = ""] = (await changed(via, settings)).result.created.map(String);
  const expected = (ofNotes: { readonly state: string; readonly reason?: string }) => {
    const known = new Map([
      [mailId, { state: "listed", tools: [told("send", "", false)] }],
      [notesId, { ...ofNotes, tools: [told("read", "To read", true), told("write", "To write", false)] }],
      [goneId, { state: "unknown", reason: "unreachable", tools: [] }],
    ]);
    return [...known.keys()].sort().map(connectionId => ({ connectionId, ...known.get(connectionId) }));
  };
  // The connections are installed soon after the settings are changed.
  const { builtins } = await vi.waitFor(async () => {
    const answer = await listTools({ via });
    expect(answer.connections).toEqual(expected({ state: "listed" }));
    return answer;
  }, 10_000);
  const reading = builtins.filter(({ readOnly }) => readOnly).map(({ name }) => name);
  expect([builtins.length, reading]).toEqual([6, ["kv/get", "kv/list"]]);
  await notes.stop();
  expect((await listTools({ via })).connections).toEqual(expected({ state: "seen", reason: "unreachable" }));

  // What another server said is not told of the one that it leads to now.
  await changed(via, [{ ...connectionTo("notes", gone.url), connectionId: notesId }]);
  const { connections } = await listTools({ via });
  expect(connections.find(({ connectionId }) => connectionId === notesId)).toMatchObject({ state: "unknown" });
});
