import { useEffect } from "react";

import { workspace } from "../../saved/workspace.js";
import { settings } from "../../saved/settings.js";
import { offeredTo } from "../grant-tool/offered.js";
import { connectionSet } from "../grant-tool/sets.js";
import { namedTools, readTools, silentConnections, toolList } from "../grant-tool/tools.js";
import type { TaskView } from "../view.js";

import { setBoxes } from "./boxes.js";
import { areWritesKnown, toolRows } from "./rows.js";

/**
 * What a task may call and what else it can be granted, and what of that was not read. Asks for the tools while it is
 * not known of each grant whether it writes, which asks every connection.
 */
export function useMayCall({ session, linked, values, faults }: TaskView) {
  const { value: list, error, isReading = false } = toolList.useSnapshot();
  const { error: settingsError } = settings.useSnapshot();
  const unbuilt = workspace.useSnapshot().value?.connections.unbuilt ?? [];
  const offered = offeredTo(session.task.taskId, linked, list ? namedTools(list, linked) : []);
  const known = { linked, tools: list, unbuilt };
  const rows = toolRows(values.tools, offered, { known, found: faults.found });
  const isAsked = !areWritesKnown(rows.filter(({ tool }) => tool));
  useEffect(() => {
    if (isAsked) {
      void readTools();
    }
  }, [isAsked]);
  const silent = list
    ? silentConnections(list, linked).map(({ connectionId, name }) => connectionSet(connectionId, name))
    : [];
  const isUnread = list === undefined || error !== undefined;
  return {
    /** The silent connections that are being asked again. */
    asked: isReading ? silent : [],
    ...{ rows, silent, unbuilt, ...setBoxes(rows, { unbuilt, silent }) },
    unread: [
      ...(isUnread ? [{ what: "The tools", error, onRetry: () => void readTools() }] : []),
      ...(linked.connections === undefined
        ? [{ what: "The connections", error: settingsError, onRetry: () => void settings.refresh() }]
        : []),
    ],
  };
}

export type MayCallReads = ReturnType<typeof useMayCall>;
