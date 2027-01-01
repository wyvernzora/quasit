import { useState } from "react";

import { type EditedTool, pinnedIn } from "../../draft/task-values.js";
import { settings } from "../../saved/settings.js";
import type { Linked } from "../../tasks/saved.js";
import { shortName } from "../../tasks/sets.js";
import { rowsFor, TextField } from "../fields/text-field.js";
import type { TaskView } from "../view.js";

import { grantLabel, newAliases } from "./grant.js";
import { namespaceOf } from "./namespace.js";
import { type Offered, offeredTo } from "./offered.js";
import type { Closing } from "./opener.js";
import { Picker } from "./picker.js";
import { usePicks } from "./picks.js";
import { namedTools, readTools, silentConnections, toolList } from "./tools.js";

interface Props {
  readonly view: TaskView;
  readonly onGrant: (picked: readonly Offered[], tools: readonly EditedTool[]) => void;
  readonly closing: Closing;
}

/** The grants of what was picked, each under an alias that is not among `held`, with what its text pins. */
function toolsOf(picked: readonly Offered[], held: readonly string[], textOf: (item: Offered) => string) {
  const aliases = newAliases(picked, held);
  return picked.map((item, index): EditedTool => {
    const pinned = pinnedIn(textOf(item)) ?? {};
    return { alias: aliases[index] ?? "", link: item.link, ...(Object.keys(pinned).length > 0 && { with: pinned }) };
  });
}

/** The tools as they were read last, and what of them was not read. */
function useTools(linked: Linked) {
  const { value: list, error } = toolList.useSnapshot();
  const { error: settingsError } = settings.useSnapshot();
  const isUnread = list === undefined || error !== undefined;
  return {
    tools: list ? namedTools(list, linked) : [],
    silent: list ? silentConnections(list, linked) : [],
    unread: [
      ...(isUnread ? [{ what: "The tools", error, onRetry: () => void readTools() }] : []),
      ...(linked.connections === undefined
        ? [{ what: "The connections", error: settingsError, onRetry: () => void settings.refresh() }]
        : []),
    ],
  };
}

/** Picks what else a task may call, with the text of what each pins: for a key-value tool the task's own namespace. */
export function ToolPicker({ view: { session, row, linked, values }, onGrant, closing }: Props) {
  const { task } = row;
  const { tools, ...reads } = useTools(linked);
  const offered = offeredTo(session.task.taskId, values.tools, linked, tools);
  const picks = usePicks(offered);
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const textOf = ({ id, namespaced }: Offered) =>
    typed[id] ?? (namespaced ? JSON.stringify({ namespace: namespaceOf(task.name) }, null, 2) : "");
  const { picked } = picks;
  const isReady = picked.length > 0 && picked.every(each => pinnedIn(textOf(each)) !== undefined);
  const grant = () => {
    const held = values.tools.map(({ alias }) => alias);
    onGrant(picked, toolsOf(picked, held, textOf));
  };
  return (
    <Picker
      title={"Tools " + shortName(task.name) + " may call"}
      {...{ offered, picks, closing, ...reads }}
      label={grantLabel(picked.length)}
      onGrant={isReady ? grant : undefined}
      field={picked.map(each => (
        <PinnedField
          key={each.id}
          item={each}
          text={textOf(each)}
          onType={text => {
            setTyped({ ...typed, [each.id]: text });
          }}
        />
      ))}
    />
  );
}

interface FieldProps {
  readonly item: Offered;
  readonly text: string;
  readonly onType: (text: string) => void;
}

const PinnedField = ({ item: { target, name }, text, onType }: FieldProps) => (
  <TextField
    name={"picked/" + target}
    label={"Pinned for " + name}
    original=""
    text={text}
    error={pinnedIn(text) ? undefined : "This is not a JSON object."}
    rows={rowsFor(text)}
    onType={onType}
  />
);
