import { useMemo, useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { cut } from "../../overview/bindings.js";
import { Help } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";
import { shortCommit } from "../../runs/words.js";
import { useRead } from "../../reads/use-read.js";

import { FileDiffPanel } from "./file-diff-panel.js";
import { changedFiles } from "./file-changes.js";
import { pairFiles, unloadableText } from "./commit-pair.js";
import { commitFiles } from "./commit-files.js";

interface Props {
  readonly task: string;
  /** The task's directory. */
  readonly dir: string;
  readonly commit: string;
  /** The commit it is compared with, `null` when every file is new. */
  readonly base: string | null;
}

/**
 * What a commit changed under the task's directory, how many files and one panel per file, the first eight until all
 * are asked for, as the overview's columns show their boxes: the difference between its files and those of
 * the commit it is compared with, each read at most once per page load. An answer for another commit is dropped, and
 * the changes are worked out once per answer, not on each drawing. A commit whose workspace does not load is named,
 * with no offer to read it again, which could not help.
 */
export function CommitDiff({ task, dir, commit, base }: Props) {
  const key = task + "\n" + commit + "\n" + (base ?? "");
  const read = useRead(() => pairFiles(commitFiles, commit, base), key);
  // The comparison whose panels are all shown; another commit shows the first ones again.
  const [all, setAll] = useState<string>();
  const { data } = read;
  const changes = useMemo(() => data && "files" in data && changedFiles(task, dir, ...data.files), [task, dir, data]);
  if (data && "unloadable" in data) {
    return <p className="text-bad">{unloadableText(data, commit, base)}</p>;
  }
  if (!changes) {
    return <Reading what={"The files of " + shortCommit(commit)} error={read.error} onRetry={read.reload} />;
  }
  if (changes.length === 0) {
    return <p className="text-muted-foreground">This commit changed none of the task files the server reads.</p>;
  }
  const { shown, hidden } = cut(changes, all === key);
  return (
    <>
      <Help>{changes.length === 1 ? "1 file changed" : String(changes.length) + " files changed"}</Help>
      {shown.map(change => (
        <FileDiffPanel key={change.label} change={change} />
      ))}
      {hidden > 0 && (
        <ConsoleButton
          small
          className="self-start"
          onClick={() => {
            setAll(key);
          }}
        >
          Show all {changes.length}
        </ConsoleButton>
      )}
    </>
  );
}
