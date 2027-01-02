import { expect, it, vi } from "vitest";

import type { SavedRunBody } from "../../../dist/durable/frames/saved-run/body.js";
import { savedPermission } from "../../../dist/saved/load/permission.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { decisions } from "../../support/durable/decisions.js";
import { taskOf as madeUp } from "../../support/durable/graph.js";
import { principal as actor } from "../../support/durable/saves.js";
import { queuedArgument } from "../../support/saved/carried-out.js";
import { mail, token } from "../../support/saved/operations.js";
import { startingWorkspace } from "../../support/saved/starting.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

/** An installation in which nothing needs the connection as it is, and a run that may use it. */
async function permittingWorkspace(...given: Parameters<typeof startingWorkspace>) {
  const workspace = await startingWorkspace(...given);
  const { mailId, pool, setAutomation, taskOf } = workspace;
  await setAutomation({ enabled: false });
  return {
    ...workspace,
    admitted: () => queuedArgument(workspace, { kind: "task", taskId: taskOf("round"), input: {}, actor }),
    connection: (changed: object = {}) => ({ ...mail, connectionId: mailId, ...changed }),
    /** What is answered now for each binding of the root, by its alias. */
    permitted: async (body: SavedRunBody, db: Queryable = pool) => {
      const hold = savedPermission(body);
      const [root] = body.selectors.tasks;
      const caller = { ...madeUp("round"), revision: root?.version ?? "" };
      const answers: Record<string, boolean> = {};
      for (const { alias, name: target } of root?.bindings ?? []) {
        answers[alias] = await hold(db, { caller, binding: { alias, target } });
      }
      return answers;
    },
  };
}

type Workspace = Awaited<ReturnType<typeof permittingWorkspace>>;

interface Row {
  /** The tools that are granted at the admission, if not `mail` alone. */
  readonly granted?: object;
  /** What is changed after that, one change of the settings after the other. */
  readonly changes: readonly (readonly object[])[];
  readonly send: boolean;
}

function rowsOf({ connection }: Workspace): Record<string, Row> {
  const all = { tools: "all" };
  const none = connection({ tools: [] });
  const account = "another team";
  return {
    "another name": { changes: [[connection({ name: "post" })]], send: true },
    "another value of the secret": { changes: [[token]], send: true },
    "a grant that is withdrawn": { changes: [[none]], send: false },
    "a grant that is withdrawn and given again": { changes: [[none], [connection()]], send: false },
    "all tools in the place of the one": { changes: [[connection(all)]], send: false },
    "nothing, with all tools granted": { granted: all, changes: [], send: true },
    "the one tool in the place of all": { granted: all, changes: [[connection()]], send: false },
    "a connection whose secret is deleted": { changes: [[{ op: "deleteSecret", name: "token" }]], send: false },
    "another account": {
      changes: [[{ ...token, account }, connection({ auth: { ...mail.auth, account } })]],
      send: false,
    },
  };
}

withPostgres("the permission of an admitted run", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is that of the access that the run was given, and of no other", async () => {
    const workspace = await permittingWorkspace(url(), opening);
    const { admitted, connection, installing, permitted } = workspace;
    for (const [name, { granted, changes, send }] of Object.entries(rowsOf(workspace))) {
      await installing(token, connection(granted));
      const body = await admitted();
      for (const change of changes) {
        await installing(...change);
      }
      expect(await permitted(body), name).toEqual({ child: true, send, kept: true });
    }
    await installing(token, connection());
    const body = await admitted();
    const { selectors } = body;
    const refused = selectors.tasks.map(task => ({
      ...task,
      bindings: task.bindings.map(binding => ({ ...binding, allowed: false })),
    }));
    const unasked = { ...body, selectors: { ...selectors, tasks: refused } };
    expect(await permitted(unasked)).toEqual({ child: false, send: false, kept: false });
    const gone: Queryable = { query: () => Promise.resolve({ rows: [], rowCount: 0 }) };
    await expect(permitted(body, gone)).rejects.toMatchObject({ code: "internal" });
  });

  it("makes a change wait until it is let go of, and sees one that it has waited for", async () => {
    const workspace = await permittingWorkspace(url(), opening);
    const { admitted, connection, installing, permitted, pool } = workspace;
    const isWaiting = () =>
      vi.waitFor(async () => {
        const waiting = `SELECT FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%quasit_authority%'`;
        expect((await pool.query(waiting)).rowCount).toBe(1);
      }, 10_000);
    const body = await admitted();
    const holder = await pool.connect();
    const other = await pool.connect();
    try {
      await holder.query("BEGIN");
      expect((await permitted(body, holder)).send).toBe(true);
      await other.query("BEGIN; SET LOCAL lock_timeout = '2s'");
      const beside = permitted(body, other).then(
        ({ send }) => send,
        () => "waited for the first",
      );
      expect(await beside).toBe(true);
      await other.query("COMMIT");
      const changing = installing(connection({ tools: [] }));
      await isWaiting();
      await holder.query("COMMIT");
      await changing;
      expect((await permitted(body)).send).toBe(false);

      await installing(connection());
      const next = await admitted();
      await holder.query("BEGIN; UPDATE quasit_authority SET generation = generation + 1, revoked = true");
      const asked = permitted(next);
      await isWaiting();
      await holder.query("COMMIT");
      expect((await asked).send).toBe(false);
    } finally {
      holder.release();
      other.release();
    }
  });
});
