import { useMemo } from "react";

import { cn } from "../../components/ui/utils.js";
import { Help, Panel } from "../../controls/panel.js";
import { colours } from "../../code/blocks.js";

import { changedSpans, marks } from "./diff-marks.js";
import type { FileChange } from "./file-changes.js";
import { type DiffLine, fileDiff, type Hunk, largest } from "./file-diff.js";

const fills = { add: "bg-diff-add", del: "bg-diff-del", same: "" } as const;
const signs = { add: "+", del: "−", same: " " } as const;
const hiddenText = {
  binary: "Not shown: this file is not text.",
  large: "Not shown: this file is larger than " + largest.toLocaleString("en") + " characters.",
  changes: "Not shown: too many changes to draw.",
} as const;
const muted = "text-[#68717d] dark:text-muted-foreground";

/**
 * One line of a hunk: its sign, its number, and its code painted, the words the change touched marked, a carriage
 * return that ends an added or removed line shown, and under the last line of a file without a newline, a row saying so.
 */
function Line({ line, path, spans }: { line: DiffLine; path: string; spans: readonly (readonly [number, number])[] }) {
  const strong = line.kind === "add" ? "bg-diff-add-strong" : "bg-diff-del-strong";
  return (
    <>
      <div className={cn("flex min-h-[19px] whitespace-pre", fills[line.kind])}>
        <span aria-hidden="true" className="w-[22px] flex-none text-center font-bold">
          {signs[line.kind]}
        </span>
        <span aria-hidden="true" className={cn("w-[34px] flex-none pr-3 text-right", muted)}>
          {line.number}
        </span>
        <span>
          {marks(line.text, path, spans).map((mark, at) => (
            <span key={at} className={cn(colours[mark.kind], mark.changed && strong)}>
              {mark.text}
            </span>
          ))}
          {line.cr && line.kind !== "same" && <span className={muted}>␍</span>}
        </span>
      </div>
      {line.noNewline && <div className={cn("min-h-[19px] pl-[56px]", muted)}>No newline at end of file</div>}
    </>
  );
}

/** A hunk under its range, when it has one. Its word marks are worked out once for the hunk. */
function HunkView({ hunk, path }: { readonly hunk: Hunk; readonly path: string }) {
  const spans = useMemo(() => changedSpans(hunk.lines), [hunk]);
  return (
    <div className="border-b border-hairline">
      {hunk.range !== undefined && (
        <div className="flex flex-wrap items-center gap-2.5 px-3.5 py-1.5">
          <Help>{hunk.range}</Help>
        </div>
      )}
      <div className="overflow-x-auto pb-1 font-mono text-[12.5px] leading-[1.45]">
        {hunk.lines.map((line, index) => (
          <Line key={index} line={line} path={path} spans={spans[index] ?? []} />
        ))}
      </div>
    </div>
  );
}

/**
 * A file a commit changed: its path and stat over its hunks, or over why they are not shown. The diff is worked out
 * once for the change, which the commit's files make once.
 */
export function FileDiffPanel({ change }: { readonly change: FileChange }) {
  const diff = useMemo(() => fileDiff(change), [change]);
  return (
    <Panel role="region" aria-label={change.label} className="gap-0 overflow-hidden p-0">
      <div className="flex items-center gap-2.5 border-b border-hairline bg-muted px-3.5 py-2">
        <span className="font-mono text-[12.5px] font-semibold">{change.label}</span>
        <Help>{diff.stat}</Help>
      </div>
      {"hidden" in diff ? (
        <p className="px-3.5 py-2 text-muted-foreground">{hiddenText[diff.hidden]}</p>
      ) : (
        diff.hunks.map((hunk, index) => <HunkView key={index} hunk={hunk} path={change.name} />)
      )}
    </Panel>
  );
}
