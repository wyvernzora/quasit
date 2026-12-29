import { typed } from "../../draft/store.js";

import { DraftEditor } from "./draft-editor.js";
import { missingFileText } from "./files.js";
import { editorMarks } from "./problems.js";
import { muted, type Published } from "./published-body.js";

interface Body extends Published {
  readonly unread: boolean;
  /** Whether the check answered for exactly the text shown, which alone may mark its lines. */
  readonly current: boolean;
}

/** The code of a task's Code tab on a server that keeps a draft, or why it is not shown. */
export function draftBody({ files, file, wanted, unread, current, found, goTo, onShown }: Body) {
  if (unread) {
    return <p className={muted}>The draft could not be read.</p>;
  }
  if (file === undefined) {
    return (
      files.error === undefined && (
        <p className={muted}>{files.data === undefined ? "Reading the files…" : missingFileText(wanted)}</p>
      )
    );
  }
  return (
    <DraftEditor
      key={file.path}
      path={file.name}
      text={file.text}
      marks={editorMarks(current, found, file.path)}
      label={file.label}
      goTo={goTo}
      onShown={onShown}
      onChange={text => {
        typed(file.path, text, file.published);
      }}
    />
  );
}
