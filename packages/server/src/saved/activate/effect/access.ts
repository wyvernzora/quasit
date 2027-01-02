import type { AuthorityKey, AuthorityMove } from "../../../store/saved/operations/generations.js";
import type { SavedConnection, SavedKey } from "../settings/form.js";

import type { Situation } from "./situation.js";

/** Why nobody may use a connection or a provider, whatever its server would say. */
export type AccessFault = "unknown_account" | "missing_secret";

/** Nothing where it may be used. A connection without a credential is of no account. */
export function accessFault(
  { auth }: { readonly auth: SavedKey | null },
  held: ReadonlySet<string>,
): AccessFault | undefined {
  if (auth?.account === null) {
    return "unknown_account";
  }
  return auth && !held.has(auth.secret) ? "missing_secret" : undefined;
}

export const isGranted = ({ tools }: SavedConnection, tool: string) => tools === "all" || tools.includes(tool);

/**
 * What a connection gives access to: where it leads, as whom, and whether it may be used at all. Neither its name nor
 * the name of its secret is part of it, so that another credential of the same account leaves it as it was.
 */
export const accessOf = (connection: SavedConnection, held: ReadonlySet<string>) => [
  ...[connection.driver, connection.address],
  ...[connection.auth?.header ?? null, connection.auth?.account ?? null],
  accessFault(connection, held) ?? null,
];

interface Authority extends AuthorityKey {
  /** Equal for equal access. */
  readonly access: string;
  readonly revoked: boolean;
}

/** Every connection, and each of its tools that may be called, or null for all of them. */
function authoritiesOf({ settings, held }: Situation): Map<string, Authority> {
  const authorities = settings.connections.flatMap((connection): Authority[] => {
    const access = JSON.stringify(accessOf(connection, held));
    const revoked = accessFault(connection, held) !== undefined;
    const tools = connection.tools === "all" ? [null] : connection.tools;
    return [
      { kind: "connection", subjectId: connection.id, access, revoked },
      ...tools.map(tool => grantOf(connection.id, tool)),
    ];
  });
  return new Map(authorities.map(authority => [`${authority.kind} ${authority.subjectId}`, authority]));
}

/** The subject of the grant of one tool, or with null of all of them. */
export const grantSubject = (connectionId: string, tool: string | null) => JSON.stringify([connectionId, tool]);

const grantOf = (connectionId: string, tool: string | null): Authority => ({
  ...{ kind: "grant", subjectId: grantSubject(connectionId, tool), access: "", revoked: false },
});

/**
 * What access is another after the change, that which is gone included. Where a list of tools becomes `all`, each of them
 * is revoked, though it may be called: whoever admits a run has to look at the grant of all tools beside it.
 */
export function authorityMoves(before: Situation, after: Situation): AuthorityMove[] {
  const earlier = authoritiesOf(before);
  const later = authoritiesOf(after);
  return [...new Map([...earlier, ...later])].flatMap(([key, { kind, subjectId }]) => {
    const was = earlier.get(key);
    const is = later.get(key);
    return was?.access === is?.access ? [] : [{ kind, subjectId, isNew: !was, revoked: is?.revoked ?? true }];
  });
}
