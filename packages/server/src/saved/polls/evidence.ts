import { digestOf } from "../../durable/admission/catalog.js";
import type { SelectedTask } from "../../durable/admission/selectors.js";
import { encodeJson } from "../../durable/encode-json.js";
import type { LivePoll } from "../../store/polls/live.js";
import type { UsedConnection } from "../admit/access.js";
import type { RunTerms } from "../admit/terms.js";

import type { PolledSource } from "./polled.js";

const byId = <Value extends { readonly id: string }>(values: readonly Value[]) =>
  values.toSorted((one, other) => (one.id < other.id ? -1 : 1));

/** What each connection says, in the order of their IDs. An empty text would prove nothing. */
const saidBy = (connections: readonly UsedConnection[], say: (connection: UsedConnection) => readonly unknown[]) =>
  connections.length === 0 ? "none" : JSON.stringify(connections.map(one => [one.id, ...say(one)]));

/** By IDs alone: another name of a task or a connection leaves the stream as it was. */
const executedOf = ({ id, driver, authored, abi, product, bindings }: SelectedTask) => [
  ...[id, driver, authored, abi, product],
  bindings.map(({ alias, target }) => [alias, target]),
];

/**
 * What tells the stream of a source from another, each part of which gives up the cursor when it changes. A source that
 * uses a connection whose account is not known has no terms, and so no evidence either.
 */
export function evidenceOf(
  terms: Pick<RunTerms, "tasks" | "connections">,
  { contract, settings }: Pick<PolledSource, "contract" | "settings">,
): LivePoll["evidence"] {
  const [root] = terms.tasks;
  const connections = byId(terms.connections);
  return {
    account: saidBy(connections, ({ account }) => [account]),
    destination: saidBy(connections, ({ driver, address }) => [driver, address]),
    sourceClosureDigest: digestOf(JSON.stringify([byId(terms.tasks).map(executedOf), connections])),
    format: root?.abi,
    contract: digestOf(encodeJson(contract.output, Infinity)),
    settingsDigest: digestOf(encodeJson(settings, Infinity)),
  };
}
