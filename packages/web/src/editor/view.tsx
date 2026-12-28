import { useState } from "react";

import { type FilesAnswer, get } from "../api/client.js";
import type { CheckAnswer } from "../api/check.js";
import { usePoll, useStored } from "../reads/hooks.js";
import { isOverlay } from "../reads/stored.js";

import type { Answer } from "./answers.js";
import { editorAside } from "./aside.js";
import { checkedCodePane } from "./code-pane.js";
import { FileTree } from "./file-tree.js";
import { editorState } from "./state.js";
import { afterSave, type Overlay, type Sent } from "./overlay.js";
import { taskOf } from "./task-name.js";
import type { TestPlan } from "./test-panel.js";

interface Props {
  readonly plan: TestPlan;
  readonly setPlan: (plan: TestPlan) => void;
  readonly onAnswer: (target: string, answer: Answer) => void;
}

/**
 * The workspace's files from `GET /files` with the changes kept in this browser as an overlay over them, the open
 * file, and check, test run and save of the changes.
 */
export function EditorView({ plan, setPlan, onAnswer }: Props) {
  const files = usePoll(() => get<FilesAnswer>("/files"), 0, false, "files");
  const [overlay, setOverlay] = useStored<Overlay>("quasit.changes", {}, isOverlay);
  const { path, goTo, open } = useOpenFile();
  const [checked, setChecked] = useState<CheckAnswer>();
  const { base, view, changed, blocked, unsaved, note } = editorState(files, overlay);
  const shown = base ?? {};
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
          checkedCodePane({ path, base: shown, overlay, view, setOverlay, checked, goTo })
        )}
      </section>
      {editorAside({
        ...{ note, files: files.data, changed, unsaved, saved, blocked, checked, setChecked, open },
        ...{ task: path && taskOf(path, view), plan, setPlan, onAnswer },
      })}
    </div>
  );
}

/** The open file, and the line to go to, counted so that going to the same line again moves there again. */
function useOpenFile() {
  const [path, setPath] = useState<string>();
  const [goTo, setGoTo] = useState<{ line: number; count: number }>();
  const open = (to: string, line?: number) => {
    setPath(to);
    if (line !== undefined) {
      setGoTo({ line, count: (goTo?.count ?? 0) + 1 });
    }
  };
  return { path, goTo, open };
}
