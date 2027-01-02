import { Chip } from "../../controls/chip.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import type { Members } from "../../saved/members.js";
import type { LiveConnection } from "../entries.js";
import { boundBy } from "../rows.js";
import { signature } from "../signature.js";
import type { ConnectionState } from "../state.js";
import type { ConnectionTool } from "../tools.js";

interface Props {
  readonly connection: LiveConnection;
  readonly state: ConnectionState;
  /** What its server told now, or before if it does not now. */
  readonly tools: readonly ConnectionTool[];
  readonly tasks: Members["tasks"] | undefined;
}

/** The heading's words: how many tools were listed just now, that they are being listed, or that they cannot be. */
function toolsNote(state: ConnectionState, count: number) {
  if (state.state === "broken") {
    return count === 0 ? "Tools can’t be listed until it works." : "As it told them before. It does not list them now.";
  }
  if (state.state === "unready") {
    return "Listed once the server has it ready.";
  }
  if (state.state === "checking") {
    return count === 0 ? "Checking it and listing its tools." : "As it told them before. Listing them again.";
  }
  if (state.state === "unknown") {
    return "";
  }
  return String(count) + (count === 1 ? " tool." : " tools.") + " Listed from the server just now.";
}

/**
 * The tools of a connection, as the design's panel draws them: each by its full name, whether it reads or writes, which
 * tasks call it, and its input and output in brief. A tool writes unless its server claims that it only reads.
 */
export function ConnectionTools({ connection: { connectionId, name }, state, tools, tasks }: Props) {
  return (
    <Panel aria-labelledby="connection-tools">
      <div className="flex flex-wrap items-baseline gap-x-2.5">
        <PanelTitle id="connection-tools">Tools</PanelTitle>
        <Help>{toolsNote(state, tools.length)}</Help>
      </div>
      {tools.map(tool => (
        <div key={tool.name} className="flex flex-col gap-1.5 border-t border-hairline py-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono text-[12.5px] font-semibold">{name + "/" + tool.name}</span>
            <Chip icon={tool.readOnly ? "read" : "write"} className="[&>svg]:size-3">
              {tool.readOnly ? "Reads" : "Writes"}
            </Chip>
            <Help className="flex-1">
              {tasks && (boundBy(tasks, connectionId, tool.name).join(", ") || "Not granted to any task")}
            </Help>
          </div>
          <div className="font-mono text-[12px] text-ink-2 [overflow-wrap:anywhere]">
            input {signature(tool.input)}
            <br />
            output {signature(tool.output)}
          </div>
        </div>
      ))}
    </Panel>
  );
}
