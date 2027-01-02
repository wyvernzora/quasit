import { CallContent, uncertainLine } from "../../run/call-panel.js";
import { callName } from "../../trace/call-facts.js";
import type { Call } from "../../trace/call-tree.js";

/** The selected call of a test: its name, whether its effect is not known, its input and its output. */
export const TestCallBox = ({ call }: { readonly call: Call }) => (
  <div className="flex flex-col gap-1.5 rounded-md border border-border bg-card px-2.5 py-2">
    <strong className="font-mono text-[12.5px]" title={call.name}>
      {callName(call)}
    </strong>
    {call.uncertainEffect && uncertainLine}
    <CallContent call={call} />
  </div>
);
