import type { ContractsAnswer } from "../tasks/may-call.js";
import type { SettingsAnswer } from "../settings/document.js";
import type { TaskEntry } from "../tasks/entries.js";

import { connectionState, toolsText } from "./state.js";
import { boundBy, connectionsOf } from "./entries.js";
import type { ConnectionRow } from "./table.js";

/** What the rows are made of: the contracts and the tasks once read, and whether the contracts are being read. */
export interface RowSources {
  readonly contracts: ContractsAnswer | undefined;
  readonly checking: boolean;
  readonly tasks: readonly TaskEntry[] | undefined;
}

/** One row per connection of the document, in its order, each with its state, its tools and what binds them. */
export function connectionRows(answer: SettingsAnswer, { contracts, checking, tasks }: RowSources): ConnectionRow[] {
  return connectionsOf(answer.settings).map(([name, entry]) => {
    const state = connectionState(name, answer.problems, contracts, checking);
    return { name, entry, state, tools: toolsText(state, contracts, name), bound: tasks && boundBy(tasks, name) };
  });
}
