import { setTimeout } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { secretSealer } from "../../../src/sealing/secret-store.js";
import { decisions } from "../../support/durable/decisions.js";
import { fakeKey } from "../../support/fake-key.js";
import { mail, token } from "../../support/saved/operations.js";
import { carryingOut, queued, runningWorkspace, type RunningWorkspace, startOf } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const withdraw = ({ change, connection }: RunningWorkspace) => change([{ ...connection, tools: [] }], "restrict");
const remove = ({ change, mailId }: RunningWorkspace) =>
  change([{ op: "removeConnection", connectionId: mailId }], "restrict");
const renew = ({ change }: RunningWorkspace) => change([{ ...token, value: "second value" }]);

/** Keep the secret as a value that the server cannot open, as after a change of its key. */
async function spoil({ change, connection, pool }: RunningWorkspace) {
  const unreadable = await secretSealer(fakeKey(8))("token", "another value");
  await pool.query("UPDATE quasit_secrets SET value = $1 WHERE name = 'token'", [unreadable]);
  await change([{ ...connection, auth: { ...mail.auth, header: "x-token" } }]);
}

/** All that a TypeScript task is told. */
const refused = "Tool failed";

const rows = [
  { what: "withdrawn before it", change: withdraw },
  // The first session lists the tools for the run, and each of the next ones is of a call.
  { what: "withdrawn in its session", change: withdraw, at: ["onList", 3] as const },
  { what: "gone with the connection", change: remove },
  { what: "lost with a credential that does not open", change: spoil },
  { what: "that of another credential", change: renew, second: "sent", credentials: ["first value", "second value"] },
];

withPostgres("the access of a call of a saved run", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each(rows)("decides on it when it is $what", async ({ change, at, second = refused, credentials }) => {
    const workspace = await runningWorkspace(url(), opening);
    const { server } = workspace;
    const runId = await queued(workspace, startOf(workspace, "pair"));
    server.meanwhile(() => change(workspace), at);
    const { output } = await carryingOut(workspace);
    const waiting = setTimeout(20_000, "it still waits", { ref: false });
    await expect(Promise.race([output(runId), waiting])).resolves.toEqual({ first: "sent", second });
    expect(server.calls.map(({ credential }) => credential)).toEqual(credentials ?? ["first value"]);
  });
});
