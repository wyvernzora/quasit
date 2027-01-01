import type { ServerResponse } from "node:http";

import { expect, it } from "vitest";

import type { JsonObject } from "@quasit/core";

import { servePeer } from "../../../../connections/test/support/peer.js";
import { serveRaw } from "../../../../driver-mcp/test/support/raw-mcp.js";
import { asAdmin } from "../../support/store/admin.ts";
import {
  admitted,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  outline,
  patience,
  scriptOf,
  startRun,
  statusOf,
} from "../../support/durable/hosted.ts";
import { credential } from "../../support/durable/hosting.ts";
import { expectNothingDone, storedRows } from "../../support/durable/killed.ts";
import { interruptions } from "../../support/durable/recorded.ts";
import { repository } from "../../support/ref-workspace.js";

const asked = "request-sentinel";
const said = "answer-sentinel";
const auth = { header: "Authorization", secret: "token" };

interface Peer {
  readonly entry: JsonObject;
  readonly tool: string;
  /** The input of the call, as its task has it. */
  readonly input: string;
  /** How many calls have come. */
  readonly calls: () => number;
}

/** A server that answers each call with these bytes and may then end the connection, or only takes the call. */
async function overHttp(bytes?: string, ends = false): Promise<Peer> {
  const peer = await servePeer("http", socket => {
    if (bytes !== undefined) {
      socket.write(bytes);
    }
    if (ends) {
      socket.end();
    }
  });
  const entry = { driver: "http", baseUrl: String(peer.url()), auth };
  const input = `{ method: "POST", path: "/orders", body: { text: "${asked}" } }`;
  return { entry, tool: "request", input, calls: () => peer.parts.length };
}

/** A server that answers each call so, or only takes it. */
async function overMcp(
  respond: (response: ServerResponse, id: number | undefined) => unknown = () => undefined,
): Promise<Peer> {
  const tools = [{ name: "send", description: "send", inputSchema: { type: "object" } }];
  const { url, methods } = await serveRaw(tools, ({ id, method }, response) => {
    if (method === "tools/call") {
      respond(response, id);
    }
    return method === "tools/call";
  });
  const calls = () => methods.filter(method => method === "tools/call").length;
  return { entry: { driver: "mcp", url, auth }, tool: "send", input: `{ text: "${asked}" }`, calls };
}

const cut = `HTTP/1.1 200 OK\r\nContent-Length: 999\r\n\r\n${said}`;
const json = { "content-type": "application/json", "mcp-session-id": "raw" };
const stream = { "content-type": "text/event-stream", "mcp-session-id": "raw" };
const failure = (id: unknown) => JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: said } });

/** The servers by what a run can know of a call to them: its whole answer, that this is lost, or nothing yet. */
const servers = async () => ({
  answered: {
    mcp_error: await overMcp((response, id) => response.writeHead(200, json).end(failure(id))),
  },
  lost: {
    http_closed: await overHttp("", true),
    http_cut: await overHttp(cut, true),
    mcp_ended: await overMcp(response => response.writeHead(200, stream).end(`: ${said}\n\n`)),
  },
  silent: {
    http_silent: await overHttp(),
    mcp_silent: await overMcp(),
  },
});

/** Makes its call twice, whatever it ends with. */
const calling = (name: string, tool: string, input: string) =>
  scriptOf(
    "jobs/root",
    `const ends: string[] = [];
    for (const nth of [1, 2]) {
      ends.push(await tools.send(${input}).then(() => "answered", () => "refused"));
    }
    return { ends };`,
    { send: `${name}/${tool}` },
  );

const mark = { reason: "unanswered_call", position: 3, path: "0/0", count: 1 };
const begun = ["0 4", "1 4:4:0:open", "2 4:4:0:enter", "3 4:4:0/0:call"];

it("a call is sent once if its answer was lost, whether the host goes on or is killed twice", async () => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const groups = await servers();
  const peers = Object.entries({ ...groups.answered, ...groups.lost, ...groups.silent });
  const connections = Object.fromEntries(peers.map(([name, { entry }]) => [name, entry]));
  const host = await hostedProcess(database, { connections });
  const ids = new Map<string, string>();
  for (const [name, { tool, input }] of peers) {
    const run = await admitted(stored, await repository(calling(name, tool, input)), { connections });
    await startRun(host, run);
    ids.set(name, run.id);
  }
  const runsOf = (group: object) => Object.keys(group).map(name => ({ name, id: ids.get(name) ?? "" }));
  const lost = runsOf(groups.lost);
  const silent = runsOf(groups.silent);
  const callsOf = (group: object) => Object.values(group as Record<string, Peer>).map(({ calls }) => calls());
  const sent = () => ({
    answered: callsOf(groups.answered),
    lost: callsOf(groups.lost),
    silent: callsOf(groups.silent),
  });
  const expected = { answered: [2], lost: [1, 1, 1], silent: [1, 1] };

  for (const { name, id } of runsOf(groups.answered)) {
    expect(await hostedOutput(host, id), name).toEqual({ ends: ["refused", "refused"] });
  }
  for (const { name, id } of lost) {
    await expect(host.ask("result", id), name).rejects.toThrow("SafeFailure: run_interrupted");
    expect(await interruptions(database, id), name).toEqual([mark]);
  }
  await expect.poll(sent, patience).toEqual(expected);
  for (const { name, id } of silent) {
    expect(await statusOf(database, id), name).toBe("PENDING");
  }
  await host.kill();

  const outputs = [host.output()];
  for (const nth of ["first", "second"]) {
    const next = await hostedProcess(database, { connections });
    for (const { name, id } of [...lost, ...silent]) {
      await expect(next.ask("result", id), `${nth} ${name}`).rejects.toThrow("run_interrupted");
      expect(await interruptions(database, id), name).toEqual([mark]);
      expect(await outline(database, id), name).toEqual(begun);
    }
    await expectNothingDone(next);
    await next.kill();
    outputs.push(next.output());
    // Two launches in a row that ended without a close would hold the runs.
    await asAdmin("DELETE FROM quasit_durable_launches", database);
  }
  expect(sent()).toEqual(expected);
  const rows = await Promise.all([...ids.values()].map(id => storedRows(database, id)));
  for (const kept of [...outputs, JSON.stringify(rows)]) {
    for (const secret of [asked, said, credential]) {
      expect(kept).not.toContain(secret);
    }
  }
}, 120_000);
