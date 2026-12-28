import type { RunSummary } from "../api/client.js";
import { callName, failureText, writeNote } from "../trace/call-facts.js";
import { timingText } from "../trace/timing.js";
import { JsonBlock, Part } from "../code/blocks.js";
import { Icon } from "../controls/icon.js";
import { Panel } from "../controls/panel.js";
import { RunStatus } from "../runs/status-mark.js";
import type { Call } from "../trace/call-tree.js";

import type { Sources } from "./source.js";
import { CodeThatRan } from "./code-that-ran.js";
import { CallExtras } from "./call-extras.js";
import { tokenRows, tokensTitle } from "./call-code.js";

interface Props {
  readonly run: RunSummary;
  readonly call: Call;
  readonly root: Call;
  readonly incompleteTail: boolean;
  readonly sources: Sources;
  readonly load: (task: string) => void;
}

/** Why a call has no output, in the design's words. */
function noOutput(call: Call) {
  if (call.status === "succeeded") {
    return undefined;
  }
  if (call.status === "running") {
    return "Still running.";
  }
  return "No output: the call " + (call.status === "failed" ? "failed" : "did not finish") + ".";
}

/**
 * The selected call as the design's panel shows it: its name and status, how it failed and what it wrote, its input
 * and output, when it ran, the tokens an inference call reported and the code it ran, then what else the trace holds.
 */
export function CallPanel({ run, call, root, incompleteTail, sources, load }: Props) {
  const failure = failureText(call);
  const wrote = writeNote(call);
  const none = noOutput(call);
  return (
    <Panel role="region" aria-labelledby="call-title" className="gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 id="call-title" className="font-mono text-[12.5px] font-bold" title={call.name}>
          {callName(call)}
        </h2>
        <RunStatus status={call.status} />
      </div>
      {failure && (
        <div className="flex items-start gap-1.5 font-semibold text-bad">
          <Icon name="failed" className="mt-0.5" />
          <span>{failure}</span>
        </div>
      )}
      {wrote && (
        <div className="flex items-center gap-2 font-semibold text-warn">
          <Icon name="write" />
          {wrote}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Part title="Input">
          <JsonBlock payload={call.input} />
        </Part>
        <Part title="Output">
          <JsonBlock payload={call.output} none={none} />
        </Part>
      </div>
      <Part title="Timing">
        <span>{timingText(call, root, Date.now())}</span>
        {call.retries.map((reason, index) => (
          <span key={index} className="text-[12.5px] text-muted-foreground">
            Asked the model again: {reason}
          </span>
        ))}
      </Part>
      {call.usage && (
        <Part title={tokensTitle(call.usage)}>
          <table className="max-w-[360px] border-separate border-spacing-0 overflow-clip rounded-lg border bg-card">
            <tbody>
              {tokenRows(call.usage).map(([label, value]) => (
                <tr key={label} className="[&:last-child>*]:border-b-0">
                  <th scope="row" className="border-b border-hairline px-2.5 py-1 text-left font-medium">
                    {label}
                  </th>
                  <td className="border-b border-hairline px-2.5 py-1 text-right font-mono text-[12.5px]">{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Part>
      )}
      <CodeThatRan {...{ run, call, sources, load }} />
      <CallExtras call={call} test={run.test === true} incompleteTail={incompleteTail} />
    </Panel>
  );
}
