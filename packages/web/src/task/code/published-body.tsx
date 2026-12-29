import { useEffect, useRef } from "react";

import type { ReadWorkspaceFiles200 } from "@quasit/api";

import { CodeLines } from "../../code/blocks.js";
import { ReadFailure } from "../../controls/read-failure.js";

import { missingFileText, type TaskFile } from "./files.js";
import { isNote, markedLines, type TaskProblems } from "./problems.js";
import type { ReadState } from "./view.js";

export const muted = "px-3 py-2.5 text-muted-foreground";

export interface Published {
  readonly files: ReadState<ReadWorkspaceFiles200>;
  readonly file: TaskFile | undefined;
  /** The file the address names. */
  readonly wanted: string | undefined;
  readonly found: TaskProblems;
  /** The line to show in the file, which `onShown` hears of once it is. */
  readonly goTo: number | undefined;
  readonly onShown: () => void;
}

/** The code of a task's Code tab as Published has it, or why it is not shown. */
export function publishedBody({ files, file, wanted, found, goTo, onShown }: Published) {
  if (files.error !== undefined) {
    return (
      <div className="px-3 py-2.5">
        <ReadFailure what="The files" error={files.error} onRetry={files.reload} />
      </div>
    );
  }
  if (files.data === undefined) {
    return <p className={muted}>Reading the files…</p>;
  }
  if (file === undefined) {
    return <p className={muted}>{missingFileText(wanted)}</p>;
  }
  return <PublishedLines key={file.path} {...{ file, found, goTo, onShown }} />;
}

interface Lines extends Pick<Published, "found" | "goTo" | "onShown"> {
  readonly file: TaskFile;
}

function PublishedLines({ file, found, goTo, onShown }: Lines) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (goTo !== undefined) {
      host.current?.firstElementChild?.children[goTo - 1]?.scrollIntoView({ block: "center" });
      onShown();
    }
  }, [goTo]);
  return (
    <div ref={host}>
      <CodeLines
        lines={file.text.split("\n")}
        path={file.name}
        marked={markedLines(
          found.own.filter(each => !isNote(each)),
          file.path,
        )}
      />
    </div>
  );
}
