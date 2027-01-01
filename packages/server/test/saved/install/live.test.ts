import { expect, it, vi } from "vitest";

import { gateIds } from "../../../src/saved/activate/decide/gates.js";
import { operate } from "../../../src/saved/activate/operate.js";
import { secretSealer } from "../../../src/sealing/secret-store.js";
import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import { decisions, type Query, replace, thrownBy } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { fakeKey } from "../../support/fake-key.js";
import { installedWorkspace, installOn, isReady, request } from "../../support/saved/installed.js";
import { completed, madeBy, mail, token, watching } from "../../support/saved/operations.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const renewed = [{ ...token, value: "second value" }];

withPostgres("the opening of what is live", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each([
    { committed: true, credential: "second value" },
    { committed: false, credential: "first value" },
  ])("tells a commit whose outcome was lost by what is live (committed: $committed)", async lost => {
    const workspace = await installedWorkspace(url(), opening);
    const { operating, command, session, stores, transport, mailId } = workspace;
    const sent = await command({ changes: renewed });
    const losing = watching(operating, statement => {
      if (statement.startsWith("INSERT INTO quasit_activation")) {
        replace(session, "COMMIT", async (query: Query) => {
          await (lost.committed ? query("COMMIT") : undefined);
          throw new Error("Query read timeout");
        });
      }
    });
    expect(await thrownBy(operate(losing, sent))).toEqual({ thrown: expect.any(UnknownCommitError) as Error });
    await stores.lost;

    const next = await installOn(workspace, (await workspace.takeOver()).saving);
    await request(next, mailId)?.send();
    expect(transport.of(mailId).at(-1)).toEqual({ credential: lost.credential, sent: 1, closes: 0 });
  });

  it("leaves shut only the connections that cannot be built, and tries them again when asked", async () => {
    const workspace = await installedWorkspace(url(), opening);
    const { change, pool, transport, mailId, openId, operating } = workspace;
    const { result } = completed(await change([{ ...mail, name: "refused", auth: null }]));
    const [refusedId = ""] = madeBy(result);
    const unreadable = await secretSealer(fakeKey(8))("token", "another value");
    await pool.query("UPDATE quasit_secrets SET value = $1", [unreadable]);
    transport.present.refused = refusedId;
    const installation = await installOn(workspace, operating);
    const ready = () => [mailId, openId, refusedId].filter(id => isReady(installation, gateIds.connection(id)));

    const refused = { connectionId: refusedId, code: "connection_refused" };
    const problems = [{ connectionId: mailId, code: "secret_unreadable" }, refused];
    expect(ready()).toEqual([openId]);
    expect(installation.state().isUnread).toBe(false);
    expect(new Set(installation.state().problems)).toEqual(new Set(problems));

    await pool.query("UPDATE quasit_secrets SET value = $1", [await operating.sealSecret("token", "third value")]);
    await installation.retry();
    expect(ready()).toEqual([mailId, openId]);
    expect(installation.state().problems).toEqual([refused]);
  });

  it("opens the rules and the workflows that can start", async () => {
    const workspace = await installedWorkspace(url(), opening);
    const { change, publishTasks, operating, mailId } = workspace;
    workspace.offer(mailId, "mail");
    workspace.answers.set(mailId, {
      ...{ state: "listed", destination: mail.address, contracts: "1" },
      tools: [{ tool: "send", description: "", input: { type: "object" }, output: { type: "object" } }],
    });
    const source = "export default () => ({});\n";
    const inputSchemaText = JSON.stringify({ type: "object", properties: { items: { type: "array" } } });
    const saved = await publishTasks([
      { ...createTask("notify", source, [{ alias: "send", select: "mail/send" }]), inputSchemaText },
      { ...createTask("healthy", source), inputSchemaText },
    ]);
    const daily = { kind: "schedule", cron: "0 8 * * *" };
    const workflows = ["notify", "healthy"].map(name => ({
      ...{ op: "setWorkflow", name, enabled: true, taskId: saved[name]?.taskId, producer: daily },
    }));
    const { result } = completed(await change(workflows));
    completed(await change([{ op: "deleteSecret", name: "token" }], "restrict"));

    const installation = await installOn(workspace, operating);
    const gates = [...madeBy(result).map(gateIds.workflow), gateIds.server];
    expect(gates.map(gate => isReady(installation, gate))).toEqual([true, true, true]);
  });
});
