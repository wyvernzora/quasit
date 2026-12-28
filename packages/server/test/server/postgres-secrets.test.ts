import { afterAll, beforeAll, expect, it } from "vitest";

import { QuasitError } from "@quasit/core";
import { openServer } from "@quasit/server";

import { asAdmin, databaseUrl, randomName, withPostgres } from "../../../store-postgres/test/database.js";
import { serveCommand } from "../../src/serve/command.js";
import { heldResponse } from "../support/api-document.js";
import { echo, fakeInference, serverWorkspace } from "../support/server-workspace.js";
import { workspaceSettings } from "../support/trigger-workspace.js";

import { countingFiles } from "./postgres-workspace.js";

/** Serve the workspace with the URL as `DATABASE_URL`. `stop()` sends SIGTERM and resolves with the exit status. */
function serve(workspace: string, url: string, args: string[] = []) {
  const lines: string[] = [];
  const errors: string[] = [];
  const listeners: (() => void)[] = [];
  const code = serveCommand(["serve", "--workspace", workspace, ...args], {
    env: { DATABASE_URL: url },
    signals: { on: (_, listener) => listeners.push(listener), off: () => undefined },
    inference: () => Promise.resolve(fakeInference().driver),
    output: { log: (line: string) => lines.push(line), error: (line: string) => errors.push(line) },
  });
  const events = () => lines.map(line => JSON.parse(line) as Record<string, unknown>);
  const stop = () => {
    for (const listener of listeners) {
      listener();
    }
    return code;
  };
  return { code, lines, errors, events, stop };
}

withPostgres("secrets with a database", () => {
  const role = { user: randomName("planted_user"), password: randomName("planted_password") };
  const database = randomName("planted_database");
  const planted = [role.user, role.password, database];

  beforeAll(async () => {
    await asAdmin(`CREATE ROLE ${role.user} LOGIN PASSWORD '${role.password}'`);
    await asAdmin(`CREATE DATABASE ${database} OWNER ${role.user}`);
  });

  afterAll(async () => {
    await asAdmin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await asAdmin(`DROP ROLE IF EXISTS ${role.user}`);
  });

  const quoted = (text: string, more: string[] = []) => [...planted, ...more].filter(secret => text.includes(secret));

  it("appear in no log line or error when the database is unreachable or refuses the login", async () => {
    const workspace = await serverWorkspace(echo);
    const unreachable = new URL(databaseUrl(database, role));
    unreachable.port = "1";
    const urls = [unreachable.toString(), databaseUrl(database, { ...role, password: `${role.password}x` })];
    for (const url of urls) {
      const serving = serve(workspace, url);
      await expect(serving.code).resolves.toBe(1);
      expect(serving.events()).toEqual([
        { level: "error", msg: "start-up failed", workspace, error: "Could not open the database" },
      ]);
      expect(quoted(serving.lines.join("\n") + serving.errors.join("\n"))).toEqual([]);
      const thrown: unknown = await openServer({
        workspace,
        env: { DATABASE_URL: url },
        inference: () => Promise.resolve(fakeInference().driver),
      }).catch((error: unknown) => error);
      expect(thrown).toBeInstanceOf(QuasitError);
      const { message, stack } = thrown as QuasitError;
      expect(message).toBe("Could not open the database");
      expect(quoted(`${message}\n${String(stack)}`)).toEqual([]);
    }
  });

  it("appear in no log line or API response when a query fails", async () => {
    const workspace = await serverWorkspace({ ...echo, ...countingFiles(1) });
    await workspaceSettings(workspace, databaseUrl(database, role));
    const serving = serve(workspace, databaseUrl(database, role), ["--api-port", "0"]);
    await expect.poll(() => serving.events()[0]?.msg).toBe("ready");
    const { apiPort, history } = serving.events()[0] ?? {};
    expect(history).toBe("postgres");
    await asAdmin("DROP TABLE quasit_run_events, quasit_runs, quasit_trigger_states", database);
    const api = `http://127.0.0.1:${String(apiPort)}`;
    const json = { "Content-Type": "application/json" };
    const answers = await Promise.all([
      fetch(`${api}/runs`).then(answer => heldResponse("GET", "/runs", answer)),
      fetch(`${api}/runs/run-1`),
      fetch(`${api}/runs`, { method: "POST", headers: json, body: JSON.stringify({ task: "echo" }) }),
    ]);
    const bodies = await Promise.all(answers.map(answer => answer.text()));
    expect(answers.map(answer => answer.status)).toEqual([503, 503, 503]);
    expect(bodies.map(body => (JSON.parse(body) as { code: string }).code)).toEqual(Array(3).fill("unavailable"));
    await expect.poll(() => serving.events().some(event => event.msg === "poll failed")).toBe(true);
    await serving.stop();
    // A failed query's own message names the table, so none of it may appear either.
    expect(quoted([...serving.lines, ...serving.errors, ...bodies].join("\n"), ["quasit_", "relation"])).toEqual([]);
  });
});
