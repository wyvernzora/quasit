import { useEffect, useState } from "react";

import type { RunSummary } from "./api.js";
import { CodeEditor } from "./code-editor.js";
import { DetailSection } from "./detail-section.js";
import { sourceBlocked, sourceFor, sourceRefusal, type Sources, sourceTask } from "./source.js";
import type { Call } from "./trace.js";

interface Props {
  readonly run: RunSummary;
  readonly calls: readonly Call[];
  readonly call: Call;
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
  readonly sources: Sources;
  readonly load: (task: string) => void;
}

/** A task's files at the run's commit as tabs, each read-only in the editor with its file's language. */
function Files({ task, files }: { task: string; files: readonly { name: string; text: string }[] }) {
  const [shown, setShown] = useState(0);
  const file = files[Math.min(shown, files.length - 1)];
  return (
    <>
      <div role="tablist" aria-label={"Files of " + task}>
        {files.map((each, index) => (
          <button
            key={each.name}
            role="tab"
            aria-selected={each === file}
            className={each === file ? "tab selected" : "tab"}
            onClick={() => {
              setShown(index);
            }}
          >
            {each.name}
          </button>
        ))}
      </div>
      {file && (
        <div role="tabpanel" aria-label={file.name}>
          <CodeEditor key={task + "\n" + file.name} path={file.name} text={file.text} />
        </div>
      )}
    </>
  );
}

/**
 * The code a call ran: its task's files at the run's commit, or for a host or connection call those of the task that
 * made it. Loaded when the section is opened. When there is nothing to show, it says which case it is.
 */
export function SourceView({ run, calls, call, open, onToggle, sources, load }: Props) {
  const target = sourceTask(calls, call);
  const blocked = sourceBlocked(run);
  const loaded = target && sourceFor(sources, target.task);
  useEffect(() => {
    if (open && target && !blocked) load(target.task);
  }, [open, target?.task, blocked]);
  return (
    <DetailSection title="Source" open={open} onToggle={onToggle}>
      {target?.calledFrom && <p className="note">Called from {target.task}</p>}
      {run.commit && !blocked && <p className="note">At commit {run.commit.slice(0, 12)}</p>}
      {blocked ? (
        <p className="state absent">{blocked}</p>
      ) : !target ? (
        <p className="state absent">No task is above this call, so there is no code to show.</p>
      ) : !loaded || "loading" in loaded ? (
        <p>Loading the source of {target.task}</p>
      ) : "error" in loaded ? (
        <p className="error">{sourceRefusal(loaded.error)}</p>
      ) : (
        <Files key={target.task} task={target.task} files={loaded.files} />
      )}
    </DetailSection>
  );
}
