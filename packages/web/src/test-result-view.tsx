import { useRef, useState } from "react";

import type { RunAnswer } from "./api.js";
import { modes } from "./call-extras.js";
import { callName, flatCalls, outcomeLine, treeMove } from "./call-facts.js";
import { JsonBlock } from "./code-blocks.js";
import { cn } from "./components/ui/utils.js";
import { Icon } from "./icon.js";
import { statusLook } from "./run-status.js";
import { resultCaption, stoppedLine } from "./test-outcome.js";
import { callTree } from "./trace.js";

const heading = "text-[13px] font-bold text-ink-2";

/**
 * One test's outcome: the caption, why it stopped, its calls as a tree with each call's mode and its output in brief or
 * how it failed, and the selected call's input and output. The tree is one tab stop: Up, Down, Home and End move.
 */
export function TestResultView({ n, answer }: { readonly n: number; readonly answer: RunAnswer | undefined }) {
  const [picked, setPicked] = useState<string>();
  const elements = useRef<(HTMLButtonElement | null)[]>([]);
  if (!answer) return <p className="text-muted-foreground">Reading the run…</p>;
  const rows = flatCalls(callTree(answer.events, answer.run.status));
  const at = Math.max(
    0,
    rows.findIndex(({ call }) => call.id === picked),
  );
  const call = rows[at]?.call;
  const stopped = stoppedLine(answer);
  return (
    <>
      <span className="font-semibold">{resultCaption(n, answer)}</span>
      {stopped !== undefined && (
        <span className="flex items-start gap-1.5 font-semibold text-bad">
          <Icon name="stopped" className="mt-0.5" />
          {stopped}
        </span>
      )}
      <div
        role="tree"
        aria-label="Calls in this test"
        className="rounded-md border border-border bg-card p-1"
        onKeyDown={event => {
          const to = treeMove(rows.length, at, event.key);
          const row = to === undefined ? undefined : rows[to];
          if (to === undefined || !row) return;
          event.preventDefault();
          elements.current[to]?.focus();
          setPicked(row.call.id);
        }}
      >
        {rows.map(({ call: each, depth }, index) => {
          const look = statusLook(each.status);
          return (
            <button
              key={each.id}
              ref={element => {
                elements.current[index] = element;
              }}
              role="treeitem"
              aria-level={depth + 1}
              aria-selected={index === at}
              tabIndex={index === at ? 0 : -1}
              onClick={() => {
                setPicked(each.id);
              }}
              style={{ paddingLeft: 6 + depth * 14 }}
              className={cn(
                "flex min-h-[30px] w-full items-start gap-2 rounded-[5px] py-1 pr-2 text-left hover:bg-accent",
                index === at && "bg-selected shadow-[inset_0_0_0_1.5px_var(--ring)] hover:bg-selected",
              )}
            >
              <Icon name={look.icon} className={cn("mt-px", look.tone)} />
              <span className="min-w-0">
                <span className="font-mono text-[12px] font-semibold" title={each.name}>
                  {callName(each)}
                </span>{" "}
                {depth > 0 && (
                  <span className="text-[12.5px] text-muted-foreground">{modes[each.mode ?? "live"].word}</span>
                )}
                <span className="block text-[12.5px] text-muted-foreground [overflow-wrap:anywhere]">
                  {outcomeLine(each)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {call && (
        <div className="flex flex-col gap-1.5 rounded-md border border-border bg-card px-2.5 py-2">
          <strong className="font-mono text-[12.5px]" title={call.name}>
            {callName(call)}
          </strong>
          <h3 className={heading}>Input</h3>
          <JsonBlock payload={call.input} />
          {call.output && <h3 className={heading}>Output, {call.mode === "mocked" ? "Mocked" : "Ran"}</h3>}
          {call.output && <JsonBlock payload={call.output} />}
        </div>
      )}
    </>
  );
}
