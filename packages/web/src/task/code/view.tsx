import { type ComponentProps, useRef, useState } from "react";

import { lazyEditor, PlainText, type SelectedRef } from "../../code/plain-text.js";
import { cn } from "../../components/ui/utils.js";
import { shortName } from "../../tasks/sets.js";
import { fromTextArea, inTextArea } from "../fields/text.js";
import { TaskTestPanel } from "../test-panel/view.js";
import type { TaskView } from "../view.js";

import type { DraftEditor } from "./draft-editor.js";
import { ProblemsStrip } from "./problems-strip.js";
import { useStatusText } from "./status.js";

/** The names under which the page shows a task's code, which say what language it is in. */
const files = { typescript: "task.ts", inference: "task.md" } as const;

const useEditor = lazyEditor(async () => (await import("./draft-editor.js")).DraftEditor);

interface Props {
  readonly view: TaskView;
  /** Whether the tab is in view. */
  readonly shown: boolean;
}

/** A task's Code tab: its code in an editor that saves to the draft, over the Problems strip, beside the test panel. */
export function TaskCode({ view, shown }: Props) {
  const { session, values, original, row, faults, mark } = view;
  const [line, setLine] = useState<number>();
  const file = files[row.task.driver];
  const { found } = faults;
  const findings = found.state === "found" ? found.report.findings : [];
  const status = useStatusText(view);
  return (
    <div className="-mx-3 grid min-h-0 flex-1 grid-cols-1 border-t border-rule @2xl:-mx-6 @2xl:grid-cols-[minmax(0,1fr)_clamp(330px,40%,410px)] @2xl:grid-rows-[minmax(0,1fr)]">
      <section aria-label="Code" className="flex h-[70svh] min-h-0 @2xl:h-auto min-w-0 flex-col">
        {codeBar(shortName(row.task.name) + "/" + file, status, mark !== undefined)}
        <div className="min-h-0 flex-1 overflow-hidden">
          <CodeEditor
            key={file}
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
      <TaskTestPanel view={view} shown={shown} />
    </div>
  );
}

/** The code in its editor, or as plain text for as long as that is not there. */
function CodeEditor(props: Omit<ComponentProps<typeof DraftEditor>, "selected">) {
  const Editor = useEditor();
  const selected: SelectedRef = useRef(undefined);
  return Editor ? (
    <Editor {...props} selected={selected} />
  ) : (
    <PlainText
      selected={selected}
      aria-label={props.label}
      className="size-full resize-none bg-card p-3 font-mono text-[12.5px] leading-[19px]"
      value={props.text}
      onChange={({ target }) => {
        props.onChange(target.value);
      }}
    />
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
