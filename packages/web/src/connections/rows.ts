import type { LiveSettings } from "@quasit/api/internal";

import { usersOf } from "../saved/links.js";
import type { Members } from "../saved/members.js";
import { pathOrder, shortName } from "../tasks/sets.js";

import { connectionState, toolsText } from "./state.js";
import type { ConnectionRow } from "./table.js";
import type { ToolsRead } from "./tools.js";

/** The live tasks that call a tool of the connection, or this one of them, by their short names. */
export const boundBy = (tasks: Members["tasks"], connectionId: string, tool?: string) =>
  usersOf(tasks, connectionId, tool).map(({ name }) => shortName(name));

/** One row per connection by its name, each with its state, its tools and what binds them, once that is read. */
export const connectionRows = (
  now: LiveSettings,
  told: ToolsRead,
  tasks: Members["tasks"] | undefined,
): ConnectionRow[] =>
  now.connections
    .toSorted((a, b) => pathOrder(a.name, b.name))
    .map(connection => {
      const { connectionId } = connection;
      const state = connectionState(connection, now, told);
      const bound = tasks && boundBy(tasks, connectionId);
      return { connection, state, tools: toolsText(state, told, connectionId), bound };
    });
