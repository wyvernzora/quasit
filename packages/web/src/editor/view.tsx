import { useState } from "react";

import { type CheckAnswer, type FilesAnswer, get } from "../api/client.js";
import { usePoll, useStored } from "../reads/hooks.js";
import { isOverlay } from "../reads/stored.js";

import type { Answer } from "./answers.js";
import { CheckPanel } from "./check-panel.js";
import { CodePane } from "./code-pane.js";
import { ContractsPanel } from "./contracts-panel.js";
import { FileTree } from "./file-tree.js";
import { editorState } from "./state.js";
import { afterSave, type Overlay, type Sent } from "./overlay.js";
import { SavePanel } from "./save-panel.js";
import { taskOf } from "./task-name.js";
import { type TestPlan, TestPanel } from "./test-panel.js";

interface Props {
  readonly plan: TestPlan;
  readonly setPlan: (plan: TestPlan) => void;
  readonly onAnswer: (target: string, answer: Answer) => void;
}

const directory = (path: string) => path.slice(0, path.lastIndexOf("/"));

/**
 * The workspace's files from `GET /files` with the changes kept in this browser as an overlay over them, the open
 * file, and check, test run and save of the changes.
 */
export function EditorView({ plan, setPlan, onAnswer }: Props) {
  const files = usePoll(() => get<FilesAnswer>("/files"), 0, false, "files");
  const [overlay, setOverlay] = useStored<Overlay>("quasit.changes", {}, isOverlay);
  const [path, setPath] = useState<string>();
  const [goTo, setGoTo] = useState<{ line: number; count: number }>();
  const [checked, setChecked] = useState<CheckAnswer>();
  const { base, view, changed, blocked, unsaved, note } = editorState(files, overlay);
  const shown = base ?? {};
  const open = (to: string, line?: number) => {
    setPath(to);
    if (line !== undefined) {
      setGoTo({ line, count: (goTo?.count ?? 0) + 1 });
    }
  };
  const saved = (answer: FilesAnswer, written: Sent) => {
    setOverlay(kept => afterSave(answer.files, kept, written));
    files.reload();
  };
  return (
    <div className="editor">
      <FileTree base={shown} overlay={overlay} setOverlay={setOverlay} selected={path} onSelect={open} />
      <section className="code-pane">
        {files.error && <p className="error">{files.error}</p>}
        {files.data?.commit && <p className="note">Files of the deployed commit {files.data.commit.slice(0, 12)}</p>}
        {path === undefined ? (
          <p>Select a file.</p>
        ) : (
          <CodePane
            path={path}
            base={shown}
            overlay={overlay}
            view={view}
            setOverlay={setOverlay}
            marks={checked?.diagnostics.filter(diagnostic => diagnostic.file === path) ?? []}
            goTo={goTo}
            declarations={checked?.types[directory(path) + "/types.d.ts"]}
          />
        )}
      </section>
      <aside>
        {note && <p className="note conflict">{note}</p>}
        <SavePanel files={files.data} overlay={changed} blocked={unsaved} onSaved={saved} />
        <CheckPanel
          overlay={changed}
          blocked={blocked}
          checked={checked}
          onChecked={setChecked}
          onOpen={diagnostic => {
            open(diagnostic.file, diagnostic.line);
          }}
        />
        <TestPanel
          task={path && taskOf(path, view)}
          plan={plan}
          setPlan={setPlan}
          overlay={changed}
          blocked={blocked}
          onAnswer={onAnswer}
        />
        <ContractsPanel />
      </aside>
    </div>
  );
}
