import { digestOf } from "../../durable/admission/catalog.js";
import type { SelectedTask } from "../../durable/admission/selectors.js";
import type { AuthorityRow } from "../../store/saved/operations/authorities.js";
import type { AuthorityKey } from "../../store/saved/operations/generations.js";
import { grantSubject } from "../activate/effect/access.js";
import { distinct, reachOf, type UsedTool } from "../activate/effect/reach.js";
import type { Situation } from "../activate/effect/situation.js";
import type { SavedConnection } from "../activate/settings/form.js";

import type { Refusal } from "./refusal.js";

/**
 * Where a connection leads and as whom. Another name of it, or another secret of the same account, leaves it as it was.
 * A request goes only to a connection that still has all of this. Without a credential it has no header and no account.
 */
const usedConnection = ({ id, driver, address, auth }: SavedConnection) => ({
  ...{ id, driver, address },
  ...{ header: auth?.header ?? null, account: auth?.account ?? null },
});

export type UsedConnection = Readonly<ReturnType<typeof usedConnection>>;

/** Equal for two connections only if a run that may use the one may use the other. It has no secret. */
export const usedIdentity = (connection: SavedConnection) => digestOf(JSON.stringify(usedConnection(connection)));

export interface Access {
  /** Those that the run may call itself. */
  readonly connections: readonly UsedConnection[];
  /** What the run was given. Once a count is another, or is revoked, the access is not that one any more. */
  readonly authorities: readonly Omit<AuthorityRow, "revoked">[];
}

/** The tools of connections that the run may call itself. */
const calledTools = (tasks: readonly SelectedTask[]): readonly UsedTool[] =>
  distinct(
    tasks.flatMap(({ bindings }) =>
      bindings.flatMap(({ target, allowed }) =>
        allowed && target.kind === "connection" ? [{ connectionId: target.id, tool: target.tool }] : [],
      ),
    ),
  );

export const connectionKey = (subjectId: string): AuthorityKey => ({ kind: "connection", subjectId });
export const grantKey = (connectionId: string, tool: string | null): AuthorityKey => ({
  kind: "grant",
  subjectId: grantSubject(connectionId, tool),
});

/** Every count that can say something of what a task leads to: for each tool its own, and that of all tools. */
export const authorityKeys = (situation: Situation, root: string): readonly AuthorityKey[] =>
  distinct(
    reachOf(situation, root).used.flatMap(({ connectionId, tool }) => [
      connectionKey(connectionId),
      grantKey(connectionId, tool),
      grantKey(connectionId, null),
    ]),
  );

/** The settings say which grant is the one that holds. The count of the other one says nothing of this access. */
const holdingKeys = ({ id, tools }: SavedConnection, tool: string) => [
  connectionKey(id),
  grantKey(id, tools === "all" ? null : tool),
];

const keyOf = ({ kind, subjectId }: AuthorityKey) => JSON.stringify([kind, subjectId]);

/** What the run holds of the connections that it may call. Each of these is there, and the settings grant each tool. */
export function accessOfRun(
  tasks: readonly SelectedTask[],
  connections: ReadonlyMap<string, SavedConnection>,
  rows: readonly AuthorityRow[],
): Access & { readonly refusals: readonly Refusal[] } {
  const called = calledTools(tasks).flatMap(({ connectionId, tool }) => {
    const connection = connections.get(connectionId);
    return connection ? [{ connection, tool }] : [];
  });
  const valid = new Map(rows.filter(({ revoked }) => !revoked).map(row => [keyOf(row), row]));
  const held = called.map(({ connection, tool }) => ({
    ...{ id: connection.id, tool },
    found: holdingKeys(connection, tool).map(key => valid.get(keyOf(key))),
  }));
  return {
    connections: distinct(called.map(({ connection }) => usedConnection(connection))),
    authorities: distinct(
      held.flatMap(({ found }) =>
        found.flatMap(row => (row ? [{ kind: row.kind, subjectId: row.subjectId, generation: row.generation }] : [])),
      ),
    ),
    refusals: held.flatMap(({ id, tool, found }) =>
      found.includes(undefined) ? [{ code: "no_authority", kind: "connection", id, tool } as const] : [],
    ),
  };
}
