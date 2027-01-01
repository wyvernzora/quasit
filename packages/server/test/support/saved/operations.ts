import { randomUUID } from "node:crypto";

import { expect, vi } from "vitest";

import type { OperationCommand } from "../../../src/saved/activate/command/accept.js";
import { operate } from "../../../src/saved/activate/operate.js";
import type { OperationOutcome } from "../../../src/saved/activate/outcome.js";
import type { Operating } from "../../../src/saved/activate/selection.js";
import type { SavedSettings } from "../../../src/saved/activate/settings/form.js";
import { decodeSettings } from "../../../src/saved/activate/settings/form.js";
import type { ConnectionAnswer } from "../../../src/saved/check/read/contracts.js";
import { checkSelection } from "../../../src/saved/check/content/check.js";
import { issueSaveWindow } from "../../../src/saved/commands/accept.js";
import { type Replacement, resourceGates, type Target } from "../../../src/saved/install/gates.js";
import { PreparationCoordinator } from "../../../src/saved/prepare/attempt/coordinator.js";
import { preparationLimits } from "../../../src/saved/prepare/limits.js";
import { prepareTask } from "../../../src/saved/prepare/task.js";
import { secretSealer } from "../../../src/sealing/secret-store.js";
import { taskFormats } from "../../../src/server/drivers.js";
import type { SaveContext } from "../../../src/saved/save/observed.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { requestIdOf } from "../../../src/store/saved/receipts/request-id.js";
import type { decisions } from "../durable/decisions.js";
import { completed as completedSave, principal, type SavedWorkspace, savedWorkspace } from "../durable/saves.js";
import { fakeKey } from "../fake-key.js";

import { acceptText, operationText, type SentOperation } from "./operating.js";
import { id as objectId, key } from "./saving.js";

export const secretKey = fakeKey(9);

/** A connection that needs a secret, and the secret, as a client could send them. */
export const mail = {
  ...{ op: "setConnection", name: "mail", driver: "http", address: "https://mail.example.test/" },
  ...{ auth: { header: "authorization", secret: "token", account: "the team" }, tools: ["send"] },
} as const;
export const token = { op: "setSecret", name: "token", account: "the team", value: "first value" } as const;

type Completed = Extract<OperationOutcome, { state: "completed" }>;

export function completed(outcome: OperationOutcome): Completed {
  expect(outcome).toMatchObject({ state: "completed" });
  return outcome as Completed;
}

/** The IDs that the changes made, with nothing for one that made none. */
export const madeBy = ({ created }: Completed["result"]) => created.map(id => id ?? "");

/** Every table that a change of the settings could write, and those of the draft, which it has to leave alone. */
const tables = [
  ...["quasit_workspace", "quasit_activation", "quasit_validation", "quasit_settings_version", "quasit_secrets"],
  ...["quasit_workflow_guard", "quasit_authority", "quasit_secret_generation", "quasit_command_receipt"],
  ...["quasit_draft_change", "quasit_draft_check"],
];

/** Every row of theirs as text, as another session sees them. */
async function rowsOf(db: Queryable) {
  const rows = tables.map(table => `SELECT '${table}' AS "table", saved::text AS row FROM ${table} AS saved`);
  return (await db.query(`${rows.join(" UNION ALL ")} ORDER BY 1, 2`)).rows as { table: string; row: string }[];
}

/** Calls `before` with each statement of a decision. What it throws is thrown in the place of the statement. */
export const watching = <Deciding extends Pick<Operating, "decide">>(
  deciding: Deciding,
  before: (statement: string) => unknown,
): Deciding => ({
  ...deciding,
  decide: work =>
    deciding.decide(scope => {
      const db: Queryable = {
        query: async (text, values) => {
          await before(text);
          return scope.db.query(text, values);
        },
      };
      return work({ ...scope, db });
    }),
});

/** What one change closed. */
export interface Closed {
  readonly activation: number;
  readonly affected: ReadonlyMap<string, Target>;
  readonly replacement: Replacement;
}

/** What changes the settings of this installation, with gates of its own. Its servers say what `answers` has, or nothing. */
export function operationsOn(workspace: SavedWorkspace) {
  const { pool, save, publish } = workspace;
  const answers = new Map<string, ConnectionAnswer>();
  const present = { mayOperate: true, contracts: "1" };
  const closed: Closed[] = [];
  const gates = resourceGates();
  const close: typeof gates.close = (activation, affected) => {
    const replacement = gates.close(activation, affected);
    closed.push({ activation, affected, replacement });
    return replacement;
  };
  const asked = vi.fn((id: string): ConnectionAnswer => answers.get(id) ?? { state: "unknown" });

  const operatingOn = (stores: Pick<Operating, "decide" | "reads">): Operating => ({
    ...{ decide: stores.decide, reads: stores.reads, receiptKey: key },
    sealSecret: secretSealer(secretKey),
    mayOperate: () => Promise.resolve(present.mayOperate),
    contextOf: (_, { connections }: SavedSettings) =>
      Promise.resolve({
        generations: { policy: "1", permissions: "1", credentials: "1", builtins: "1" },
        builtins: workspace.present.context.builtins,
        connections: connections.map(({ id, name, address }) => ({
          ...{ id, name, destination: address, contracts: present.contracts },
        })),
      }),
    contracts: {
      builtins: () => Promise.resolve({ generation: "1", tools: [] }),
      connection: ({ id }) => Promise.resolve(asked(id)),
    },
    check: job => checkSelection(job, { ...preparationLimits, timeoutMs: 25_000 }),
    gates: { close },
  });
  const operating = operatingOn(workspace.saving);

  const heads = async () => {
    const sql = `SELECT installation_id AS "installationId", restore_epoch AS "restoreEpoch", live_activation AS "liveId",
      owner_generation AS "ownerGeneration" FROM quasit_workspace`;
    return (await pool.query(sql)).rows[0] as Record<
      "installationId" | "restoreEpoch" | "liveId" | "ownerGeneration",
      string
    >;
  };

  /** A command with a nonce of its own, from an operator who saw what is live now unless `sent` says otherwise. */
  async function command(sent: SentOperation & Readonly<Record<string, unknown>>): Promise<OperationCommand> {
    const seen = await heads();
    const window = issueSaveWindow(key, { restoreEpoch: seen.restoreEpoch, principal, now: Date.now() });
    const text = operationText({ ...seen, requestId: requestIdOf(window, randomUUID()), ...sent });
    return acceptText(text, { principal, installationId: seen.installationId });
  }

  return {
    ...workspace,
    operating,
    operatingOn,
    answers,
    asked,
    present,
    closed,
    /** Whether work could start on a dependency now. */
    isReady: (id: string) => gates.prepare([id], () => ({ release: () => undefined })) !== undefined,
    /** As for the live installation, where what could not be built stays so until it is changed or tried again. */
    isAbsent: (id: string) => gates.isAbsent(id) || gates.failed().includes(id),
    /** Have nothing of what the last change closed built. */
    notInstalled: async () => {
      const { affected, replacement } = closed.at(-1) ?? {};
      for (const id of affected?.keys() ?? []) {
        await replacement?.install(id, () => Promise.reject(new Error("It cannot be built")));
      }
    },
    /** Install all that a change closed, or else the last one. Answers what was opened. */
    installed: async (change = closed.at(-1)) => {
      const { affected, replacement } = change ?? {};
      const opened = [...(affected?.keys() ?? [])].map(async id => {
        const isOpen = await replacement?.install(id, () => Promise.resolve({ release: () => undefined }));
        return isOpen ? [id] : [];
      });
      return (await Promise.all(opened)).flat();
    },
    command,
    rows: () => rowsOf(pool),
    change: async (changes: readonly unknown[], intent: SentOperation["intent"] = "configure") =>
      operate(operating, await command({ changes, intent })),
    /** Have saves find this connection by its name, and these of the server's own tools. */
    offer: (id: string, name: string, builtins: SaveContext["builtins"] = []) => {
      workspace.present.context = { ...workspace.present.context, builtins, connections: [{ id: objectId(id), name }] };
    },
    /** Save these tasks, prepare them and make them live. Answers what they are, by their names. */
    publishTasks: async (edits: readonly unknown[]) => {
      const { result } = completedSave(await save({ edits }));
      const prepare = (request: Parameters<typeof prepareTask>[0]) =>
        Promise.resolve(prepareTask(request, taskFormats, preparationLimits));
      const coordinator = new PreparationCoordinator({ decide: operating.decide, reads: pool, prepare });
      await coordinator.prepare({ snapshotId: result.draftId, tasks: "all" });
      await publish();
      const tasks = result.tasks.map(({ name, taskId, versionId }) => [name, { taskId, versionId }] as const);
      return Object.fromEntries(tasks) as Record<string, { taskId: string; versionId: string }>;
    },
    /** The settings that are live. */
    settings: async () => {
      const { rows } = await pool.query(`SELECT policy AS bytes, digest FROM quasit_settings_version AS stored
        JOIN quasit_activation AS live ON live.settings_id = stored.id
        JOIN quasit_workspace AS head ON head.live_activation = live.id`);
      return decodeSettings(rows[0] as Parameters<typeof decodeSettings>[0]);
    },
  };
}

/** An installation whose settings are changed. */
export const operatingWorkspace = async (url: string, opening: Pick<ReturnType<typeof decisions>, "openStores">) =>
  operationsOn(await savedWorkspace(url, opening));

export type OperatingWorkspace = Awaited<ReturnType<typeof operatingWorkspace>>;
