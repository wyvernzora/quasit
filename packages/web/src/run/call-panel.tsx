import type { RunSelection } from "@quasit/api/internal";

import { failureText } from "../trace/call-facts.js";
import { JsonBlock, Part } from "../code/blocks.js";
import { Icon } from "../controls/icon.js";
import { Panel } from "../controls/panel.js";
import { RunStatus } from "../runs/status-mark.js";
import type { Call } from "../trace/call-tree.js";

import { CodeThatRan } from "./code-that-ran.js";
import { CallExtras } from "./call-extras.js";
import { timingPart, tokensPart } from "./call-figures.js";

interface Props {
  readonly runId: string;
  readonly selection: RunSelection;
  readonly call: Call;
  readonly root: Call;
}

const noInput = (call: Call) =>
  call.incomplete ? "The input is not told." : "No input: the call was refused before it had one.";

/** Why a call has no output, in the design's words. */
function noOutput({ status }: Call) {
  switch (status) {
    case "succeeded":
      return "The output is not told.";
    case "running":
      return "Still running.";
    case "unfinished":
      return "No output is told, and it is not known how the call ended.";
    default:
      return "No output: the call " + (status === "failed" ? "failed" : "did not finish") + ".";
  }
}

/** What a call was given and what it answered, or why either is not there. */
export const CallContent = ({ call }: { readonly call: Call }) => (
  <>
    <Part title="Input">
      <JsonBlock payload={call.input} none={call.input ? undefined : noInput(call)} />
    </Part>
    <Part title="Output">
      <JsonBlock payload={call.output} none={call.output ? undefined : noOutput(call)} />
    </Part>
  </>
);

function failureLine(failure: string) {
  return (
    <div className="flex items-start gap-1.5 font-semibold text-bad">
      <Icon name="failed" className="mt-0.5" />
      <span>{failure}</span>
    </div>
  );
}

export const uncertainLine = (
  <div className="flex items-center gap-2 font-semibold text-warn">
    <Icon name="write" />
    It is not known whether this call changed something outside of the run.
  </div>
);

/**
 * The selected call as the design's panel shows it: its name and status, how it failed, its input and output, when it
 * ran, the tokens an inference call reported and the code it ran, then what else is told of it.
 */
export function CallPanel({ runId, selection, call, root }: Props) {
  const failure = failureText(call);
  return (
    <Panel role="region" aria-labelledby="call-title" className="gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 id="call-title" className="font-mono text-[12.5px] font-bold">
          {call.name}
        </h2>
        <RunStatus status={call.status} />
      </div>
      {failure && failureLine(failure)}
      {call.uncertainEffect && uncertainLine}
      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
        <CallContent call={call} />
      </div>
      {timingPart(call, root)}
      {call.driver === "inference" && call.usage && tokensPart(call.usage)}
      <CodeThatRan {...{ runId, selection, call }} />
      <CallExtras call={call} />
    </Panel>
  );
}
