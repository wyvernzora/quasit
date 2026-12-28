import { callName } from "../../trace/call-facts.js";
import { JsonBlock } from "../../code/blocks.js";
import type { Call } from "../../trace/call-tree.js";

import { answeredWord } from "./outcome.js";

const heading = "text-[13px] font-bold text-ink-2";

/** The selected call of a test: its name, its input, and its output with how it was answered or that it ran. */
export function TestCallBox({ call, pinned }: { readonly call: Call; readonly pinned: ReadonlySet<string> }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border bg-card px-2.5 py-2">
      <strong className="font-mono text-[12.5px]" title={call.name}>
        {callName(call)}
      </strong>
      <h3 className={heading}>Input</h3>
      <JsonBlock payload={call.input} />
      {call.output && <h3 className={heading}>Output, {answeredWord(call, pinned) ?? "Ran"}</h3>}
      {call.output && <JsonBlock payload={call.output} />}
    </div>
  );
}
