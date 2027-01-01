import { inspect } from "node:util";

import { expect, it, onTestFinished, vi } from "vitest";

import { decodeChangeEvidence } from "../../../src/saved/activate/decide/evidence.js";
import { operate } from "../../../src/saved/activate/operate.js";
import { encodeSettings } from "../../../src/saved/activate/settings/form.js";
import { sealedSecretStore } from "../../../src/sealing/secret-store.js";
import { fixedInput } from "../../../src/workflows/input.js";
import { postgresSecretStore } from "../../../src/store/secrets/store.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { completed, madeBy, mail, operatingWorkspace, secretKey, token } from "../../support/saved/operations.js";
import { withPostgres } from "../../support/store/database.js";

vi.mock("../../../src/workflows/input.js", { spy: true });
vi.setConfig({ testTimeout: 60_000 });

const items = JSON.stringify({ type: "object", properties: { items: { type: "array" } } });
const object = { type: "object" };
/** A task that a workflow can start. */
const started = (name: string, source = "export default () => ({});\n", tools: readonly unknown[] = []) => ({
  ...createTask(name, source, tools),
  inputSchemaText: items,
});
const notifying = started("notify", undefined, [{ alias: "send", select: "mail/send" }]);
const daily = { kind: "schedule", cron: "0 8 * * *" } as const;
const workflow = (taskId: string | undefined, name: string, enabled = true) => ({
  ...{ op: "setWorkflow", name, enabled, taskId, producer: daily },
});
const switched = (workflowId: string, enabled: boolean) => ({ op: "switchWorkflow", workflowId, enabled });

withPostgres("a change of the settings", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** Two enabled workflows, of which `n` starts a task that calls a tool of `mail`, and `h` one that calls nothing. */
  async function running() {
    const workspace = await operatingWorkspace(url(), opening);
    const { change, answers, pool, offer } = workspace;
    const connected = completed(await change([mail, token]));
    const [mailId = ""] = madeBy(connected.result);
    offer(mailId, "mail");
    answers.set(mailId, {
      ...{ state: "listed", destination: mail.address, contracts: "1" },
      tools: [{ tool: "send", description: "", input: object, output: object }],
    });
    const saved = await workspace.publishTasks([notifying, started("crm/healthy")]);
    const tasks = { notify: saved.notify?.taskId, healthy: saved["crm/healthy"]?.taskId };
    const { result } = completed(await change([workflow(tasks.notify, "n"), workflow(tasks.healthy, "h")]));
    const [n = "", h = ""] = madeBy(result);
    /** The counters of a workflow, or nothing for one without. */
    const counters = async (id: string) => {
      const sql = `SELECT action_generation::int AS action, timer_generation::int AS timer, effective_at AS at, retired
        FROM quasit_workflow_guard WHERE workflow_id = $1`;
      return (await pool.query(sql, [id])).rows[0] as Record<"action" | "timer" | "at", number> & { retired: boolean };
    };
    const access = async () => {
      const sql = `SELECT kind, subject_id AS id, generation::int AS count, revoked FROM quasit_authority ORDER BY 1, 2`;
      return (await pool.query(sql)).rows as { kind: string; id: string; count: number; revoked: boolean }[];
    };
    const evidence = async (validationId: string) => {
      const sql = "SELECT scope, evidence, expires_at::float8 AS until FROM quasit_validation WHERE id = $1";
      const [row] = (await pool.query(sql, [validationId])).rows as {
        scope: string;
        evidence: Buffer;
        until: number;
      }[];
      return { ...decodeChangeEvidence(row?.evidence ?? Buffer.of()), scope: row?.scope, until: row?.until };
    };
    const outage = () => {
      answers.clear();
      workspace.asked.mockClear();
    };
    return { ...workspace, saved, tasks, mailId, n, h, result, counters, access, evidence, outage };
  }

  it("has what it lets a workflow do checked, and keeps which interfaces were only seen before", async () => {
    const { change, n, evidence, answers, mailId, result, tasks } = await running();
    expect(await evidence(result.validationId)).toMatchObject({
      ...{ scope: "operation", rule: "configuration", ruleVersion: 1, blocked: [] },
      expansions: [{ kind: "workflow" }, { kind: "workflow" }],
      check: { taskIds: [tasks.notify, tasks.healthy].sort(), assumed: [] },
    });
    completed(await change([switched(n, false)]));
    const listed = answers.get(mailId);
    answers.set(mailId, { ...listed, state: "seen" } as never);
    const again = completed(await change([switched(n, true)]));
    expect(await evidence(again.result.validationId)).toMatchObject({
      check: { taskIds: [tasks.notify], assumed: [{ taskId: tasks.notify, tool: "send", basis: "same destination" }] },
    });
  });

  it("does not switch on what cannot be checked, and leaves its neighbour to be changed", async () => {
    const { change, n, h, outage, tasks, rows } = await running();
    completed(await change([switched(n, false), switched(h, false)]));
    outage();
    const before = await rows();
    expect(await change([switched(n, true), switched(h, true)])).toMatchObject({
      state: "rejected",
      rejections: [{ code: "unverified_task", kind: "task", id: tasks.notify, workflowId: n }],
    });
    expect(await rows()).toEqual(before);
    completed(await change([switched(h, true)]));
  });

  it("is not made in another context than it was checked in", async () => {
    const { change, n, command, operating, present, rows, settings } = await running();
    completed(await change([switched(n, false)]));
    const before = await rows();
    const sent = await command({ changes: [switched(n, true)] });
    const check = async (...job: Parameters<typeof operating.check>) => {
      const result = await operating.check(...job);
      present.contracts = "2";
      return result;
    };
    const unavailable = { state: "unavailable", reason: "context_changed" };
    expect(await operate({ ...operating, check }, sent)).toMatchObject(unavailable);
    present.contracts = "1";
    // Nor where whoever tells the context changes what it gave.
    const shared = await operating.contextOf(operating.reads, await settings());
    const changing = async (...job: Parameters<typeof operating.check>) => {
      const result = await operating.check(...job);
      shared.connections.forEach(connection => Object.assign(connection, { contracts: "2" }));
      return result;
    };
    const sharing = { ...operating, check: changing, contextOf: () => Promise.resolve(shared) };
    expect(await operate(sharing, sent)).toMatchObject(unavailable);
    expect(await rows()).toEqual(before);
    // What takes away was not checked, but what a name is of is told by the context too.
    const contextOf = async (...given: Parameters<typeof operating.contextOf>) => {
      const context = await operating.contextOf(...given);
      present.contracts = "3";
      return context;
    };
    const less = await command({ changes: [{ op: "deleteSecret", name: "token" }], intent: "restrict" });
    expect(await operate({ ...operating, contextOf }, less)).toMatchObject(unavailable);
    completed(await operate(operating, less));
  });

  it("goes by what is live, whatever the draft is", async () => {
    const { change, save, n, rows } = await running();
    await save({ edits: [createTask("malformed", "export default (: => ;")] });
    const drafted = (await rows()).filter(({ table }) => table.startsWith("quasit_draft"));
    completed(await change([switched(n, false)]));
    completed(await change([switched(n, true)]));
    expect((await rows()).filter(({ table }) => table.startsWith("quasit_draft"))).toEqual(drafted);
  });

  it("does not break a workflow that works, but repairs one beside another that stays blocked", async () => {
    const { change, n, mailId, pool, asked } = await running();
    const away = { ...mail, connectionId: mailId, address: "https://elsewhere.example.test/" };
    const broken = (code: string) => ({ state: "rejected", rejections: [{ code, workflowId: n }] });
    expect(await change([{ op: "removeConnection", connectionId: mailId }])).toMatchObject(
      broken("unknown_connection"),
    );
    expect(await change([{ ...mail, connectionId: mailId, tools: [] }])).toMatchObject(broken("no_grant"));
    expect(await change([{ op: "deleteSecret", name: "token" }])).toMatchObject(broken("missing_secret"));
    // A task has a name below this one.
    const ambiguous = await change([{ ...mail, connectionId: mailId, name: "crm" }]);
    expect(ambiguous).toMatchObject({ state: "rejected", rejections: [{ code: "ambiguous_name" }] });
    // The new destination is asked nothing, since nobody has allowed it yet.
    expect(await change([away])).toMatchObject(broken("unverified_task"));
    expect((await pool.query("SELECT FROM quasit_activation WHERE cause = 'operation'")).rowCount).toBe(2);
    completed(await change([switched(n, false)]));
    asked.mockClear();
    const elsewhere = { header: { header: "x-key" }, account: { account: "others" }, secret: { secret: "next" } };
    for (const [name, other] of Object.entries(elsewhere)) {
      const { secret, account, ...auth } = { ...mail.auth, ...other };
      const moved = [
        { ...mail, connectionId: mailId, auth: { ...auth, secret, account } },
        { ...token, name: secret, account },
      ];
      expect(await change([...moved, switched(n, true)]), name).toMatchObject(broken("unverified_task"));
    }
    expect(asked).not.toHaveBeenCalled();
  });

  it("lets what is broken stay so while something else is put right", async () => {
    const { change, save, publish, pool, settings, mailId, n, h, tasks, saved, counters } = await running();
    completed(await change([{ op: "deleteSecret", name: "token" }], "restrict"));
    expect(completed(await change([switched(h, false)])).result.blocked).toEqual([n]);
    completed(await change([token]));
    await save({
      versions: [saved.notify],
      edits: [{ op: "deleteTask", taskId: tasks.notify, cases: [], confirm: true }],
    });
    await publish();
    expect(completed(await change([switched(h, true)])).result.blocked).toEqual([n]);
    expect(await change([workflow(tasks.notify, "another")])).toMatchObject({
      rejections: [{ code: "unknown_task", kind: "task", id: tasks.notify, change: 0 }],
    });
    const before = await counters(n);
    const repaired = completed(await change([{ ...workflow(tasks.healthy, "n"), workflowId: n }]));
    expect(repaired.result.blocked).toEqual([]);
    expect(await counters(n)).toMatchObject({ action: before.action + 1, timer: before.timer + 1 });
    // Rules can become stricter, and a product can be damaged.
    const { workflows, connections, server } = await settings();
    const refused = encodeSettings({
      server: { ...server, failureTaskId: "gone" },
      workflows: workflows.map(one => ({ ...one, name: `${one.name} ` })),
      connections: connections.map(one => ({ ...one, driver: "ftp" })),
    });
    await pool.query("UPDATE quasit_settings_version SET policy = $1, digest = $2", [refused.bytes, refused.digest]);
    await pool.query("UPDATE quasit_task_outcome SET product = 'damaged' WHERE product IS NOT NULL");
    expect(completed(await change([switched(n, false)])).result.blocked).toEqual([h, null]);
    const another = { ...mail, name: "another", driver: "ftp", auth: null };
    expect(await change([another])).toMatchObject({ rejections: [{ code: "connection_refused", change: 0 }] });
    // What is refused can be taken from, but not be put in another way that is refused.
    const same = { ...mail, connectionId: mailId, driver: "ftp" };
    for (const [moved, rejection] of [
      [
        { ...same, address: "https://me:word@mail.example.test/" },
        { code: "connection_refused", id: mailId },
      ],
      [
        { ...same, auth: { ...mail.auth, header: "X-Other" } },
        { code: "connection_refused", id: mailId },
      ],
      [
        { ...workflow(tasks.healthy, "other ", false), workflowId: n },
        { code: "workflow_name", id: n },
      ],
    ] as const) {
      expect(await change([moved])).toMatchObject({ rejections: [rejection] });
    }
    completed(await change([{ ...same, tools: [] }], "restrict"));
  });

  it("takes away with every server gone", async () => {
    const { change, outage, asked, n, h, mailId, evidence, settings, pool, operating } = await running();
    outage();
    const check = vi.spyOn(operating, "check").mockRejectedValue(new Error("No checker"));
    const contextless = await change([switched(h, false)], "restrict");
    const steps: [readonly unknown[], object, readonly string[]][] = [
      [[{ ...token, value: "second value" }], { reductions: [{ kind: "secret_renewed", id: "token" }] }, []],
      [[{ ...mail, connectionId: mailId, tools: [] }], { reductions: [{ kind: "connection_narrowed" }] }, [n]],
      [[{ op: "deleteSecret", name: "token" }], { reductions: [{ kind: "secret_deleted" }] }, [n]],
      [[{ op: "removeConnection", connectionId: mailId }], { reductions: [{ kind: "connection_removed" }] }, [n]],
      [[{ op: "removeWorkflow", workflowId: n }], { reductions: [{ kind: "workflow_removed" }] }, []],
    ];
    expect(completed(contextless).result.rule).toBe("restriction");
    for (const [changes, findings, blocked] of steps) {
      const { result } = completed(await change(changes, "restrict"));
      const told = await evidence(result.validationId);
      expect(told).toMatchObject({ rule: "restriction", expansions: [], check: null, scope: "operation", ...findings });
      expect({ told: told.blocked, result: result.blocked }).toEqual({ told: blocked, result: blocked });
    }
    expect(await settings()).toMatchObject({ workflows: [{ id: h, enabled: false }], connections: [] });
    expect((await pool.query("SELECT FROM quasit_secrets")).rowCount).toBe(0);
    expect(asked).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });

  it("is no restriction because its sender says so", async () => {
    const { change, mailId, rows } = await running();
    const before = await rows();
    const elsewhere = { ...mail, connectionId: mailId, address: "https://elsewhere.example.test/" };
    for (const changes of [
      [elsewhere, { ...token, value: "second value" }],
      [
        { op: "removeConnection", connectionId: mailId },
        { ...elsewhere, connectionId: undefined, tools: [] },
      ],
    ]) {
      const outcome = await change(changes, "restrict");
      expect(outcome).toMatchObject({ state: "rejected" });
      expect(JSON.stringify(outcome)).toContain("not_a_restriction");
    }
    const swapped = { ...mail, connectionId: mailId, auth: { ...mail.auth, account: "others" } };
    expect(await change([swapped], "restrict")).toMatchObject({ rejections: [{ code: "secret_required" }] });
    expect(await rows()).toEqual(before);
  });

  it("renews a secret of the same account without a count of anything but the secret", async () => {
    const { operating, command, change, n, mailId, counters, access, settings, pool, result } = await running();
    const before = { counters: await counters(n), access: await access(), settings: await settings() };
    const sent = await command({ changes: [{ ...token, value: "second value" }] });
    const renewing = operate(operating, sent);
    (sent.secrets as Map<string, string>).clear();
    const renewed = completed(await renewing);
    expect({ counters: await counters(n), access: await access(), settings: await settings() }).toEqual(before);
    expect(renewed.result.settingsId).toBe(result.settingsId);
    const sql = "SELECT generation::int AS count, deleted FROM quasit_secret_generation";
    expect((await pool.query(sql)).rows).toEqual([{ count: 2, deleted: false }]);
    const secrets = sealedSecretStore(postgresSecretStore(pool), secretKey);
    expect(await secrets.values()).toEqual(new Map([["token", "second value"]]));
    // Another account is another access, for the connection and for what uses it.
    completed(await change([switched(n, false)]));
    const auth = { ...mail.auth, account: "others" };
    completed(
      await change([
        { ...mail, connectionId: mailId, auth },
        { ...token, account: "others" },
      ]),
    );
    expect(await access()).toMatchObject([
      { kind: "connection", count: 2 },
      { kind: "grant", count: 1 },
    ]);
  });

  it("counts on from what was there before, also where it comes back as it was", async () => {
    const { change, n, mailId, counters, access, tasks } = await running();
    const first = await counters(n);
    expect(first).toMatchObject({ action: 1, timer: 1, retired: false });
    completed(await change([{ ...workflow(tasks.notify, "n"), workflowId: n, overlap: true }]));
    expect(await counters(n)).toEqual({ ...first, action: 2 });
    const off = completed(await change([switched(n, false)]));
    const on = completed(await change([switched(n, true)]));
    expect(off.result.activatedAt).toBeGreaterThan(first.at);
    expect(await counters(n)).toEqual({ action: 2, timer: 3, at: on.result.activatedAt, retired: false });
    completed(await change([{ op: "removeWorkflow", workflowId: n }], "restrict"));
    expect(await counters(n)).toMatchObject({ action: 3, timer: 4, retired: true });
    completed(await change([{ ...workflow(tasks.notify, "n"), workflowId: n }]));
    expect(await counters(n)).toMatchObject({ action: 4, timer: 5, retired: false });
    const grant = async () => (await access()).find(({ kind }) => kind === "grant");
    completed(await change([{ ...mail, connectionId: mailId, tools: [] }], "restrict"));
    expect(await grant()).toMatchObject({ count: 2, revoked: true });
    completed(await change([{ op: "removeConnection", connectionId: mailId }], "restrict"));
    expect(await access()).toMatchObject([
      { count: 2, revoked: true },
      { count: 2, revoked: true },
    ]);
    // It was left without a user, so its value has to come with the connection that takes it up.
    const back = { ...mail, connectionId: mailId };
    expect(await change([back])).toMatchObject({ rejections: [{ code: "secret_required", id: "token" }] });
    // Nobody may ask the connection before it is live, so what starts on it has to be off until then.
    completed(await change([back, token, switched(n, false)]));
    completed(await change([switched(n, true)]));
    expect(await access()).toMatchObject([
      { kind: "connection", count: 3, revoked: false },
      { kind: "grant", count: 3, revoked: false },
    ]);
  });

  it("names the settings as they are stored where it keeps them", async () => {
    const { pool, change } = await operatingWorkspace(url(), opening);
    await postgresSecretStore(pool).set("token", "sealed");
    const { result } = completed(await change([{ op: "deleteSecret", name: "token" }], "restrict"));
    const sql = `SELECT evidence, settings.digest FROM quasit_validation AS validation
      JOIN quasit_settings_version AS settings ON settings.id = validation.settings_id WHERE validation.id = $1`;
    const [row] = (await pool.query(sql, [result.validationId])).rows as { evidence: Buffer; digest: string }[];
    expect(decodeChangeEvidence(row?.evidence ?? Buffer.of()).settings.digest).toBe(row?.digest);
  });

  it("has each input looked at once, and lets other work come between two of them", async () => {
    const { change, publishTasks } = await operatingWorkspace(url(), opening);
    const inputSchemaText = JSON.stringify({ type: "object", properties: { items: { type: "array" }, at: {} } });
    const { timed } = await publishTasks([{ ...started("timed"), inputSchemaText }]);
    const turn = vi.fn(() => (next = setImmediate(turn)));
    let next = setImmediate(turn);
    onTestFinished(() => {
      clearImmediate(next);
    });
    vi.mocked(fixedInput).mockClear();
    completed(await change(["one", "two"].map(name => ({ ...workflow(timed?.taskId, name), input: { at: name } }))));
    const [first = NaN, second = NaN, ...more] = vi.mocked(fixedInput).mock.invocationCallOrder;
    expect(more).toEqual([]);
    expect(turn.mock.invocationCallOrder.some(at => at > first && at < second)).toBe(true);
  });

  it("leaves no value of a secret anywhere but sealed", async () => {
    const { change, pool, mailId, command, operating } = await running();
    const value = "a value that must not be seen";
    const logged = vi.spyOn(console, "error");
    const told: unknown[] = [
      await change([{ ...token, value }]),
      await change([{ ...token, value, account: "others" }]),
      await change([{ ...token, name: "spare", value }]),
      await operate(
        { ...operating, sealSecret: () => Promise.reject(new Error("No key")) },
        await command({ changes: [{ ...token, value }] }),
      ).catch(String),
      await change(
        [
          { op: "deleteSecret", name: "token" },
          { ...mail, connectionId: mailId, auth: null },
        ],
        "restrict",
      ),
    ];
    const { rows: tables } = await pool.query(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema()",
    );
    for (const { name } of tables as { name: string }[]) {
      told.push((await pool.query(`SELECT to_jsonb(one) AS row FROM ${name} AS one`)).rows);
    }
    const hex = Buffer.from(value).toString("hex");
    const text = inspect([told, logged.mock.calls], { depth: Infinity, maxArrayLength: null, maxStringLength: null });
    expect(text).toContain("account_mismatch");
    expect(text.includes(value) || text.includes(hex) || text.includes(Buffer.from(value).toString("base64"))).toBe(
      false,
    );
  });
});
