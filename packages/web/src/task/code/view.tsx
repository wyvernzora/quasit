import { useState } from "react";

import { cn } from "../../components/ui/utils.js";
import { isBeingSaved } from "../../draft/task-edits.js";
import { savingText } from "../../draft/words.js";
import { shortName } from "../../tasks/sets.js";
import { fromTextArea, inTextArea } from "../fields/text.js";
import { editedText, type TaskView } from "../view.js";

import { DraftEditor } from "./draft-editor.js";
import { ProblemsStrip } from "./problems-strip.js";

/** A read as `useRead` holds it: its answer or why it failed, and how to read it again. */
export interface ReadState<T> {
  readonly data?: T;
  readonly error?: string;
  readonly reload: () => void;
}

/** The names under which the page shows a task's code, which say what language it is in. */
const files = { typescript: "task.ts", inference: "task.md" } as const;

/** A task's Code tab: its code in an editor that saves to the draft, over the Problems strip. */
export function TaskCode({ view }: { readonly view: TaskView }) {
  const { session, values, original, row, faults, mark } = view;
  const isSaving = isBeingSaved(session.useSnapshot());
  const [line, setLine] = useState<number>();
  const file = files[session.task.driver];
  const { found } = faults;
  const findings = found.state === "found" ? found.report.findings : [];
  const status = isSaving ? savingText : editedText(view);
  return (
    <div className="-mx-6 grid min-h-0 flex-1 grid-flow-col auto-cols-[minmax(330px,410px)] grid-cols-[minmax(50vw,1fr)] grid-rows-[minmax(0,1fr)] border-t border-rule">
      <section aria-label="Code" className="flex min-h-0 min-w-0 flex-col">
        {codeBar(shortName(row.task.name) + "/" + file, status, mark !== undefined)}
        <div className="min-h-0 flex-1 overflow-hidden">
          <DraftEditor
            path={file}
            text={inTextArea(values.source)}
            marks={findings.filter(({ field }) => field === "source")}
            label={file}
            goTo={line}
            onShown={() => {
              setLine(undefined);
            }}
            onChange={text => {
              session.edit({ source: fromTextArea(original.source, text) });
            }}
          />
        </div>
        <ProblemsStrip view={view} onGo={setLine} />
      </section>
    </div>
  );
}

/** The code's name and how the draft has it, on the draft's violet while that differs from what is live. */
const codeBar = (name: string, status: string, isDrafted: boolean) => (
  <div
    className={cn(
      "flex min-h-[42px] flex-wrap items-center gap-2.5 border-b border-border px-3 py-1.5",
      isDrafted && "bg-draft-fill",
    )}
  >
    <span className="font-mono text-[12.5px] font-semibold">{name}</span>
    <span className={cn("text-[12.5px] font-semibold text-muted-foreground", isDrafted && "text-draft-ink")}>
      {status}
    </span>
  </div>
);
