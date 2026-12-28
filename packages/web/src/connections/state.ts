import type { ContractsAnswer } from "../tasks/may-call.js";
import type { Problem } from "../settings/document.js";

import { connectionTools } from "./entries.js";

/** A secret as `GET /secrets` lists it: never its value, only when it was last set and whether it can be read. */
export interface SecretEntry {
  readonly name: string;
  readonly updatedAt: number;
  readonly unreadable?: true;
}

/** What `GET /secrets` answers: whether the server keeps secrets, and the ones it keeps. */
export interface SecretsAnswer {
  readonly enabled: boolean;
  readonly secrets: readonly SecretEntry[];
}

/** A secret a connection names, as the server holds it: set when, not set, or set and unreadable. */
export type SecretState =
  | { readonly state: "set"; readonly updatedAt: number }
  | { readonly state: "missing" }
  | { readonly state: "unreadable" };

/** How the server holds the secret `name`, by `GET /secrets`. */
export function secretState(secrets: SecretsAnswer, name: string): SecretState {
  const found = secrets.secrets.find(secret => secret.name === name);
  if (found === undefined) {
    return { state: "missing" };
  }
  return found.unreadable ? { state: "unreadable" } : { state: "set", updatedAt: found.updatedAt };
}

/** The first problem the server lists under the entry of the connection `name`. */
export const connectionProblem = (problems: readonly Problem[], name: string) =>
  problems.find(
    ({ path }) => path === "/settings/connections/" + name || path.startsWith("/settings/connections/" + name + "/"),
  );

const reasons = new Map([
  ["secret_missing", "Secret is not set"],
  ["secret_unreadable", "Secret cannot be read"],
  ["secrets_off", "Secret store is off"],
  ["taken_by_mount", "Name taken by a mount"],
  ["taken_by_task", "Name taken by a task"],
]);

/**
 * Whether a connection works: broken for a problem the server lists, with its reason, or for not answering the live
 * listing; checking while the listing is read; working once it answered; unknown when it could not be read.
 */
export type ConnectionState =
  | { readonly state: "working" | "checking" | "unknown" }
  | { readonly state: "broken"; readonly reason: string; readonly problem?: Problem };

/** The state of the connection `name`, from the settings' problems and the contracts, `checking` while they are read. */
export function connectionState(
  name: string,
  problems: readonly Problem[],
  contracts: ContractsAnswer | undefined,
  checking: boolean,
): ConnectionState {
  const problem = connectionProblem(problems, name);
  if (problem) {
    return { state: "broken", reason: reasons.get(problem.code) ?? problem.message, problem };
  }
  if (checking) {
    return { state: "checking" };
  }
  if (contracts === undefined) {
    return { state: "unknown" };
  }
  return contracts.unreachable.includes(name) ? { state: "broken", reason: "Not answering" } : { state: "working" };
}

/** The Tools cell: how many tools the connection lists, "…" while checking, a dash when broken or unknown. */
export function toolsText(state: ConnectionState, contracts: ContractsAnswer | undefined, name: string) {
  if (state.state === "checking") {
    return "…";
  }
  if (state.state !== "working" || contracts === undefined) {
    return "—";
  }
  return String(connectionTools(contracts, name).length);
}
