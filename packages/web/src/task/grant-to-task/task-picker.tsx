import { useSay } from "../../controls/toast.js";
import { draftState, typed, useDraftState } from "../../draft/store.js";
import { useRead } from "../../reads/use-read.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";
import { namesText } from "../grant-tool/grant.js";
import type { Offered } from "../grant-tool/offered.js";
import type { Closing } from "../grant-tool/opener.js";
import { Picker } from "../grant-tool/picker.js";
import { usePicks } from "../grant-tool/picks.js";
import { publishedFiles } from "../history/commit-files.js";
import { grantsToast } from "../may-call/toast.js";

import { type Addition, grantedToText, grantToControl, takersOf } from "./grant.js";
import { offeredFrom } from "./offered.js";

interface Props {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  readonly closing: Closing;
}

/** Picks the tasks that may call this one, and writes the grant into the `task.yaml` of each. */
export function TaskPicker({ task: { name }, tasks, commit, closing }: Props) {
  const offered = offeredFrom(name, tasks);
  const picks = usePicks(offered);
  const { picked } = picks;
  const { additions, ...words } = grantToControl(name, picked.length, useTakers(picked, tasks, commit));
  const write = useWrite(name);
  const grant = (all: readonly Addition[]) => () => {
    write(picked, all);
  };
  return (
    <Picker
      title={"Tasks that may call " + shortName(name)}
      {...{ offered, picks, words, closing }}
      onGrant={additions && grant(additions)}
    />
  );
}

/** The files of the tasks picked, Published's read once any is; one the draft does not hold has no text when that failed. */
function useTakers(picked: readonly Offered[], tasks: readonly TaskEntry[], commit: string | undefined) {
  const { files: drafted } = useDraftState();
  const { data, error } = useRead(() => publishedFiles(commit), picked.length > 0 ? (commit ?? "") : undefined);
  return data === undefined && error === undefined
    ? "reading"
    : takersOf(picked, tasks, { drafted, published: data ?? {} });
}

/** Writes the files into the draft as text typed into them is, which stores them in one request, and says so. */
function useWrite(task: string) {
  const say = useSay();
  return (picked: readonly Offered[], additions: readonly Addition[]) => {
    const starts = draftState().files.size === 0;
    for (const { path, text, published } of additions) {
      typed(path, text, published);
    }
    say(grantsToast(additions, namesText(picked), grantedToText(task, picked, starts)), "draft");
  };
}
