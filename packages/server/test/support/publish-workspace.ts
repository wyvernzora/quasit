import { expect, onTestFinished } from "vitest";

import type { JsonObject } from "@quasit/core";
import { type LogEntry, openServer, type Server, type ServerHost } from "@quasit/server";

import { commit, git } from "../../../../test/git-fixture.js";

import { call } from "./api-workspace.js";
import { base } from "./pull-workspace.js";
import { repository } from "./ref-workspace.js";
import { fakeInference, put } from "./server-workspace.js";
import { workspaceSettings } from "./trigger-workspace.js";

/** The base workspace of the pull tests with a failure task whose types pass the check, which a publish runs. */
export const checked = {
  ...base,
  "tasks/notify/task.ts": "export default (input: { [key: string]: unknown }) => input;\n",
};

/**
 * A server with `--publish` at `main` of a new repository holding `files`, `checked` unless given, with the API on a
 * free port and the fake inference driver, closed when the test finishes. `draft` stores a draft and answers its
 * version, `publish` asks for one to be published, `advance` commits on `main` behind the server's back and `snapshot`
 * reads what a refused publish must leave as it was. `prepare` changes the repository before the server starts.
 */
export async function publishServer(
  files: Record<string, string> = checked,
  host: Partial<ServerHost> = {},
  prepare: (root: string) => void = () => undefined,
) {
  const { root, head } = await repository(files);
  prepare(root);
  const entries: LogEntry[] = [];
  const fake = fakeInference();
  const server: Server = await openServer({
    workspace: root,
    ref: "main",
    memory: true,
    publish: true,
    ...(await workspaceSettings(root)),
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fake.driver),
    log: entry => entries.push(entry),
    ...host,
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const port = server.apiPort ?? 0;
  /** Store `overlay` as the draft `name` over `version`, 0 to create it, and answer its new version. */
  async function draft(name: string, overlay: JsonObject, version = 0) {
    const stored = await call(port, "PUT", "/drafts/" + name, JSON.stringify({ version, overlay }));
    expect(stored.status).toBe(200);
    return (stored.json as { version: number }).version;
  }
  const publish = (name: string, version: number, message = "Change the tasks\n") =>
    call(port, "POST", `/drafts/${name}/publish`, JSON.stringify({ version, message }));
  const branch = () => git(root, "rev-parse", "refs/heads/main");
  /** Commit `changed` on `main`, and answer the new commit. */
  async function advance(changed: Record<string, string>) {
    await put(root, changed);
    return commit(root);
  }
  const seen = (msg: string) => entries.filter(entry => entry.msg === msg);
  /** What `unchanged` compares: the deployed commit, the branch, the drafts, the settings and the workflows. */
  async function snapshot() {
    const drafts = await Promise.all(
      ((await call(port, "GET", "/drafts")).json as { drafts: { name: string }[] }).drafts.map(
        async ({ name }) => (await call(port, "GET", "/drafts/" + name)).json,
      ),
    );
    return {
      commit: server.commit,
      tasks: server.tasks,
      workflows: server.workflows,
      shown: (await call(port, "GET", "/commit")).json,
      branch: branch(),
      drafts,
      settings: (await call(port, "GET", "/settings")).json,
    };
  }
  return { root, head, server, entries, port, fake, draft, publish, branch, advance, seen, snapshot };
}

/** The author, the committer, the parents and the message of `commit`, and whether it carries a signature. */
export function described(root: string, commit: string) {
  const raw = git(root, "cat-file", "commit", commit);
  return {
    author: git(root, "log", "-1", "--format=%an <%ae>", commit),
    committer: git(root, "log", "-1", "--format=%cn <%ce>", commit),
    parents: git(root, "log", "-1", "--format=%P", commit),
    message: git(root, "log", "-1", "--format=%B", commit),
    signed: /^gpgsig/m.test(raw),
  };
}
