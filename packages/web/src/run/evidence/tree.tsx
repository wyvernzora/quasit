import { JsonBlock, Part } from "../../code/blocks.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import { RunStatus } from "../../runs/status-mark.js";
import { tokensPart } from "../call-figures.js";

import { RecordedText } from "./disclosed.js";
import type { InvocationNode, RunTree } from "./nodes.js";
import { TurnView } from "./turn.js";

/** The calls and turns of a run under their callers, with what its evidence lacks said where it is lacking. */
export function RunTreePanel({ run }: { readonly run: RunTree }) {
  return (
    <Panel role="region" aria-label="Recorded run">
      <PanelTitle>Recorded run</PanelTitle>
      {statusLine(run)}
      {run.usage ? tokensPart(run.usage) : <Help>The run asked no model.</Help>}
      {run.calls.length === 0 ? <Help>The run recorded no call.</Help> : <Nodes nodes={run.calls} />}
    </Panel>
  );
}

const Nodes = ({ nodes }: { readonly nodes: InvocationNode["children"] }) => (
  <ol className="m-0 flex list-none flex-col gap-3 p-0">
    {nodes.map((node, index) => (
      <li key={index}>{node.kind === "turn" ? <TurnView turn={node} /> : <InvocationView call={node} />}</li>
    ))}
  </ol>
);

function InvocationView({ call }: { readonly call: InvocationNode }) {
  const { path, callId, name, input, output, errorText, retries, usage, children } = call;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[12.5px] font-semibold">{name}</span>
        <Help>{callId === undefined ? path : `${path}, ${callId}`}</Help>
      </span>
      {statusLine(call)}
      <Part title="Input">
        <JsonBlock payload={input} />
      </Part>
      <Part title="Output">
        <JsonBlock payload={output} />
      </Part>
      {errorText && (
        <Part title="Reported error">
          <RecordedText text={errorText} />
        </Part>
      )}
      {retries.map(({ attempt, reason }) => (
        <Help key={attempt}>{`Tried again as request ${String(attempt + 1)}: ${reason}`}</Help>
      ))}
      {usage && tokensPart(usage)}
      {children.length > 0 && (
        <div className="border-l border-hairline pl-4">
          <Nodes nodes={children} />
        </div>
      )}
    </div>
  );
}

function statusLine({ status, incomplete, error }: Pick<InvocationNode, "status" | "incomplete" | "error">) {
  const isUnfinished = status === "unfinished";
  return (
    <span className="flex flex-wrap items-center gap-2">
      {isUnfinished && incomplete ? (
        <RunStatus status={status} text="No recorded end" />
      ) : (
        <RunStatus status={isUnfinished ? "running" : status} />
      )}
      {error !== undefined && <span className="text-bad">{error}</span>}
      {incomplete && <span className="text-bad">Incomplete: evidence is missing or contradicts itself.</span>}
    </span>
  );
}
