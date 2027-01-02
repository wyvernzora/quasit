import { expect, it, vi } from "vitest";

import { operate } from "../../../src/saved/activate/operate.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { completed, mail, operatingWorkspace, token, watching } from "../../support/saved/operations.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const isWrite = (statement: string) => /^(INSERT|UPDATE|DELETE)/.test(statement);
const second = [
  { ...token, value: "second value" },
  { ...mail, name: "other" },
];

withPostgres("the commit of a change of the settings", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** An installation with a draft that is not live, one connection and its secret. */
  async function connected() {
    const workspace = await operatingWorkspace(url(), opening);
    await workspace.save({ edits: [createTask("a")] });
    completed(await workspace.change([mail, token]));
    return workspace;
  }

  it("shows nothing until all of it is there, whichever write fails", async () => {
    const { operating, rows, command } = await connected();
    const sent = await command({ changes: second });
    const before = await rows();
    const written: string[] = [];
    const recording = watching(operating, async statement => {
      if (isWrite(statement)) {
        written.push(statement.replace(/^(\w+)(?: INTO)? (\w+)[^]*/, "$1 $2"));
        expect(await rows()).toEqual(before);
      }
    });
    const failure = new Error("The write failed");
    // The pending receipt, the secret, the settings, the evidence, the activation, three counters, the heads, the result.
    for (let failing = 1; failing <= 10; failing += 1) {
      let count = 0;
      const broken = watching(operating, statement => {
        count += Number(isWrite(statement));
        if (count === failing) {
          throw failure;
        }
      });
      await expect(operate(broken, sent), String(failing)).rejects.toMatchObject({ cause: failure });
      expect(await rows(), String(failing)).toEqual(before);
    }
    completed(await operate(recording, sent));
    expect(written).toEqual([
      ...["INSERT quasit_command_receipt", "INSERT quasit_secrets", "INSERT quasit_settings_version"],
      ...["INSERT quasit_validation", "INSERT quasit_activation", "INSERT quasit_workflow_guard"],
      ...["INSERT quasit_authority", "INSERT quasit_secret_generation"],
      ...["UPDATE quasit_workspace", "UPDATE quasit_command_receipt"],
    ]);
  });

  it("locks the workspace, then the counters of automations, of access and of secrets", async () => {
    const { operating, command } = await connected();
    const locked: string[] = [];
    const recording = watching(operating, statement => {
      if (statement.includes("FOR UPDATE")) {
        locked.push(/FROM (\w+)/.exec(statement)?.[1] ?? "");
      }
    });
    completed(await operate(recording, await command({ changes: second })));
    expect(locked).toEqual([
      ...["quasit_workspace", "quasit_workspace"],
      ...["quasit_workflow_guard", "quasit_authority", "quasit_secret_generation"],
    ]);
  });

  it("follows what was live with its actor and its time, and leaves the draft and the code alone", async () => {
    const workspace = await connected();
    const { pool, command, operating } = workspace;
    const heads = "SELECT draft_snapshot, draft_seq, code_seq, visible_seq::int, live_activation FROM quasit_workspace";
    const [before] = (await pool.query(heads)).rows as Record<string, unknown>[];
    const { result, actor } = completed(await operate(operating, await command({ changes: second })));
    const [after] = (await pool.query(heads)).rows as Record<string, unknown>[];
    expect(after).toEqual({
      ...before,
      visible_seq: Number(before?.visible_seq) + 1,
      live_activation: result.activationId,
    });
    const activation = `SELECT live.seq::text, before.id AS predecessor, live.settings_id AS settings, live.validation_id AS
        validation, live.cause, live.actor, live.activated_at AS at, live.snapshot_id = before.snapshot_id AS "isSameSet"
      FROM quasit_activation AS live JOIN quasit_activation AS before ON before.seq = live.predecessor WHERE live.id = $1`;
    expect((await pool.query(activation, [result.activationId])).rows).toEqual([
      {
        ...{ seq: result.activation, predecessor: before?.live_activation, cause: "operation", actor },
        ...{ settings: result.settingsId, validation: result.validationId, at: result.activatedAt, isSameSet: true },
      },
    ]);
  });

  it("is made by exactly one of two who saw the same", async () => {
    const { operating, command, rows, settings } = await connected();
    const sent = (name: string) =>
      command({
        changes: [
          { ...mail, name },
          { ...token, value: name },
        ],
      });
    const both = { one: await sent("one"), two: await sent("two") };
    const [one, two] = await Promise.all([operate(operating, both.one), operate(operating, both.two)]);
    expect([one.state, two.state].sort()).toEqual(["completed", "conflict"]);
    const winner = one.state === "completed" ? "one" : "two";
    expect((await settings()).connections.map(({ name }) => name).sort()).toEqual(["mail", winner]);
    const stored = await rows();
    // The first one, the one that connected and the one that won.
    expect(stored.filter(({ table }) => table === "quasit_activation")).toHaveLength(3);
    const loser = one.state === "conflict" ? one : two;
    expect(loser).toMatchObject({ precondition: "live" });
    expect(await operate(operating, winner === "one" ? both.two : both.one)).toEqual(loser);
    expect(await rows()).toEqual(stored);
  });

  it("is told again to who sends the same once more, whatever was changed since", async () => {
    const { operating, command, change, rows, pool } = await connected();
    const sent = await command({ changes: second });
    const first = completed(await operate(operating, sent));
    completed(await change([{ ...mail, name: "third" }]));
    const before = await rows();
    const again = completed(await operate(operating, sent));
    expect(again).toMatchObject({ result: first.result, actor: first.actor });
    expect(again.heads.liveId).not.toBe(first.result.activationId);
    const { request, receipt } = sent;
    const { requestId, liveId } = request;
    const other = [{ ...token, value: "another value" }, second[1]];
    expect(await operate(operating, await command({ changes: other, requestId, liveId }))).toMatchObject({
      ...{ state: "refused", reason: "conflict" },
    });
    const stranger = { ...sent, receipt: { ...receipt, principal: "other@example.test" } };
    expect(await operate(operating, stranger)).toMatchObject({ state: "refused", reason: "conflict" });
    expect(await rows()).toEqual(before);
    await pool.query("UPDATE quasit_command_receipt SET result = '{}'");
    await expect(operate(operating, sent)).rejects.toThrow("The result of a change of the settings has another form");
  });

  it("happens once for two calls with the same command", async () => {
    const { operating, command, rows, closed, installed } = await connected();
    const sent = await command({ changes: second });
    const [one, other] = await Promise.all([operate(operating, sent), operate(operating, sent)]);
    const { result } = completed(one);
    expect(completed(other).result).toEqual(result);
    // The gates of the call that found it made are open to what the other one installs.
    const made = closed.find(({ activation }) => String(activation) === result.activation);
    expect(closed).toHaveLength(3);
    expect(await installed(made)).toHaveLength(2);
    expect((await rows()).filter(({ table }) => table === "quasit_activation")).toHaveLength(3);
  });

  it("looks at everything again that changed while it waited", async () => {
    const workspace = await connected();
    const { operating, command, pool, present, rows } = workspace;
    const meanwhile: [string, () => unknown, object][] = [
      ["who may", () => (present.mayOperate = false), { state: "refused", reason: "unauthorized" }],
      [
        "another owner",
        () => pool.query("UPDATE quasit_workspace SET owner_generation = owner_generation + 1"),
        { state: "conflict", precondition: "ownerGeneration" },
      ],
      [
        "another epoch",
        () => pool.query("UPDATE quasit_workspace SET restore_epoch = restore_epoch + 1"),
        { state: "refused", reason: "restoreEpoch" },
      ],
      [
        "a secret that is gone",
        () => pool.query("DELETE FROM quasit_secrets"),
        { state: "unavailable", reason: "context_changed" },
      ],
    ];
    for (const [name, happen, outcome] of meanwhile) {
      const sent = await command({ changes: second });
      let before: unknown;
      const sealSecret = async (...given: Parameters<typeof operating.sealSecret>) => {
        await happen();
        before = await rows();
        return operating.sealSecret(...given);
      };
      expect(await operate({ ...operating, sealSecret }, sent), name).toMatchObject(outcome);
      expect(await rows(), name).toEqual(before);
      present.mayOperate = true;
    }
  });

  it("is not made on evidence that ran out while it waited for the workspace", async () => {
    const { operating, command, rows } = await connected();
    const before = await rows();
    const early = { ...operating.reads };
    early.query = async (text, values) => {
      const answer = await operating.reads.query(text, values);
      return text.startsWith("SELECT extract(epoch")
        ? { ...answer, rows: [{ now: Date.now() - 11 * 60_000 }] }
        : answer;
    };
    expect(await operate({ ...operating, reads: early }, await command({ changes: second }))).toMatchObject({
      ...{ state: "unavailable", reason: "context_changed" },
    });
    expect(await rows()).toEqual(before);
  });
});
