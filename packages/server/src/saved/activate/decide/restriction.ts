import { limitNames } from "../../prepare/contract.js";
import type { AppliedChanges } from "../settings/apply.js";
import {
  sameConnection,
  sameProvider,
  sameServer,
  sameAutomation,
  type SavedConnection,
  type SavedServer,
  type SavedSettings,
} from "../settings/form.js";

/** One thing that a change takes away, or a secret that it only renews. */
export type Reduction =
  | { readonly kind: "workflow_removed" | "workflow_disabled"; readonly id: string }
  | { readonly kind: "connection_removed"; readonly id: string }
  /** Some of its tools may not be called any more. */
  | { readonly kind: "connection_narrowed"; readonly id: string }
  | { readonly kind: "provider_removed"; readonly id: string }
  | { readonly kind: "secret_deleted"; readonly id: string }
  /** It had a value of the same account, which is known, and everything that uses it is as it was or narrower. */
  | { readonly kind: "secret_renewed"; readonly id: string }
  /** Limits that are no higher, less that is kept, or no failure task any more. */
  | { readonly kind: "server_narrowed" };

/** What the evidence of a change stores as the kind of an automation. */
const storedAutomation = "workflow";

/** What a change adds or puts in the place of something else, so that nobody can tell from it alone what it allows. */
export interface Expansion {
  readonly kind: typeof storedAutomation | "connection" | "provider" | "secret" | "server";
  /** The server has none. */
  readonly id?: string;
}

/** The kind by the name that it has wherever it is not stored. */
export const toldKind = (kind: Expansion["kind"]) => (kind === storedAutomation ? "automation" : kind);

interface Finding {
  readonly reductions: readonly Reduction[];
  readonly expansions: readonly Expansion[];
}

const reduced = (...reductions: Reduction[]): Finding => ({ reductions, expansions: [] });
const expanded = (expansion: Expansion): Finding => ({ reductions: [], expansions: [expansion] });

interface Compared {
  readonly before: SavedSettings;
  readonly after: SavedSettings;
}

function automationFindings({ before, after }: Compared): Finding[] {
  const earlier = new Map(before.automations.map(one => [one.id, one]));
  const later = new Set(after.automations.map(({ id }) => id));
  const removed = before.automations.filter(({ id }) => !later.has(id));
  const kept = after.automations.map((automation): Finding => {
    const { id } = automation;
    const was = earlier.get(id);
    if (was && sameAutomation(was, automation)) {
      return reduced();
    }
    const isSwitchedOff = was?.enabled && sameAutomation({ ...was, enabled: false }, automation);
    return isSwitchedOff ? reduced({ kind: "workflow_disabled", id }) : expanded({ kind: storedAutomation, id });
  });
  return [...removed.map(({ id }) => reduced({ kind: "workflow_removed", id })), ...kept];
}

/** Whether every tool that may be called afterwards could be called before. */
const isNarrower = (before: SavedConnection["tools"], after: SavedConnection["tools"]) =>
  before === "all" || (after !== "all" && after.every(tool => before.includes(tool)));

function connectionFindings({ before, after }: Compared): Finding[] {
  const earlier = new Map<string, SavedConnection>(before.connections.map(one => [one.id, one]));
  const later = new Set<string>(after.connections.map(({ id }) => id));
  const removed = before.connections.filter(({ id }) => !later.has(id));
  const kept = after.connections.map((connection): Finding => {
    const { id, tools } = connection;
    const was = earlier.get(id);
    if (was && sameConnection(was, connection)) {
      return reduced();
    }
    const isNarrowed = was && isNarrower(was.tools, tools) && sameConnection({ ...was, tools }, connection);
    return isNarrowed ? reduced({ kind: "connection_narrowed", id }) : expanded({ kind: "connection", id });
  });
  return [...removed.map(({ id }) => reduced({ kind: "connection_removed", id })), ...kept];
}

function providerFindings({ before, after }: Compared): Finding[] {
  const earlier = new Map(before.providers.map(one => [one.id, one]));
  const later = new Set(after.providers.map(({ id }) => id));
  const removed = before.providers.filter(({ id }) => !later.has(id));
  const added = after.providers.filter(provider => {
    const was = earlier.get(provider.id);
    return !was || !sameProvider(was, provider);
  });
  return [
    ...removed.map(({ id }) => reduced({ kind: "provider_removed", id })),
    ...added.map(({ id }) => expanded({ kind: "provider", id })),
  ];
}

/** A limit that is left out is the host's, which is not known to be higher or lower than any. */
function isNoHigher(before: SavedServer, after: SavedServer) {
  const limits = limitNames.every(name => {
    const was = before.limits[name];
    const is = after.limits[name];
    return was === is || (was !== undefined && is !== undefined && is <= was);
  });
  const sessions =
    before.maxSessions === after.maxSessions ||
    (before.maxSessions !== null && after.maxSessions !== null && after.maxSessions <= before.maxSessions);
  return limits && sessions;
}

function serverFinding({ before: { server: before }, after: { server: after } }: Compared): Finding {
  if (sameServer(before, after)) {
    return reduced();
  }
  const keepsNoMore = before.captureConversation || !after.captureConversation;
  const reportsNoMore = after.failureTaskId === null || after.failureTaskId === before.failureTaskId;
  return isNoHigher(before, after) && keepsNoMore && reportsNoMore
    ? reduced({ kind: "server_narrowed" })
    : expanded({ kind: "server" });
}

/** A new value is only known to add nothing where there was one of the same account, which has to be known. */
function secretFindings({ before }: Compared, held: ReadonlySet<string>, { set, deleted }: AppliedChanges): Finding[] {
  const accounts = new Map(
    [...before.connections, ...before.providers].map(({ auth }) => [auth?.secret, auth?.account]),
  );
  const renewed = [...set].map(([id, account]) =>
    account !== null && held.has(id) && accounts.get(id) === account
      ? reduced({ kind: "secret_renewed", id })
      : expanded({ kind: "secret", id }),
  );
  return [...renewed, ...deleted.map(id => reduced({ kind: "secret_deleted", id }))];
}

/**
 * Tells from the two settings alone what a change takes away and what it adds, whatever its sender says that it does.
 * Every difference is one or the other, and anything that is not known to take away is an expansion. `held` has the
 * names of the secrets that have a value before, each of the account that what uses it had.
 */
export function findingsOf(before: SavedSettings, held: ReadonlySet<string>, applied: AppliedChanges): Finding {
  const compared = { before, after: applied.settings };
  const findings = [
    ...automationFindings(compared),
    ...connectionFindings(compared),
    ...providerFindings(compared),
    serverFinding(compared),
    ...secretFindings(compared, held, applied),
  ];
  return {
    reductions: findings.flatMap(({ reductions }) => reductions),
    expansions: findings.flatMap(({ expansions }) => expansions),
  };
}
