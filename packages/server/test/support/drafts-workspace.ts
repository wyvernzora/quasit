import { onTestFinished } from "vitest";

import { type LogEntry, openServer, type ServerHost } from "@quasit/server";

import { commit } from "../../../../test/git-fixture.js";

import { call } from "./api-workspace.js";
import { echoing, repository } from "./ref-workspace.js";
import { fakeInference, put } from "./server-workspace.js";

/**
 * A server at `main` of a new repository whose `echo` says `first`, beside `files`, with `--publish` unless `host`
 * says otherwise, the API on a free port and the fake inference driver, closed when the test finishes. `advance`
 * commits on `main`, and `draft` and `write` call the drafts' routes.
 */
export async function draftServer(host: Partial<ServerHost> = {}, files: Record<string, string> = {}) {
  const { root, head } = await repository({ ...echoing("first"), ...files });
  const entries: LogEntry[] = [];
  const server = await openServer({
    workspace: root,
    ref: "main",
    memory: true,
    publish: true,
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fakeInference().driver),
    log: entry => entries.push(entry),
    ...host,
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const port = server.apiPort ?? 0;
  const advance = async (from: string) => {
    await put(root, echoing(from));
    return commit(root);
  };
  /** One request to `/drafts`, or to `/drafts/<name>` with a name. */
  const draft = (method: string, name?: string, body?: string) =>
    call(port, method, name === undefined ? "/drafts" : "/drafts/" + name, body).then(got => ({
      status: got.status,
      json: got.json,
    }));
  const write = (name: string, version: number, overlay: unknown) =>
    draft("PUT", name, JSON.stringify({ version, overlay }));
  const logged = (msg: string) => entries.filter(entry => entry.msg === msg);
  return { root, head, server, port, entries, advance, draft, write, logged };
}
