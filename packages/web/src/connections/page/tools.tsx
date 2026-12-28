import { Chip } from "../../controls/chip.js";
import type { ConnectionState } from "../state.js";
import { connectionTools, readsOnly, toolUsers, unusableTools } from "../entries.js";
import type { ContractsAnswer } from "../../tasks/may-call.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import { signature } from "../signature.js";
import type { TaskEntry } from "../../tasks/entries.js";

interface Props {
  readonly name: string;
  readonly state: ConnectionState;
  readonly contracts: ContractsAnswer | undefined;
  readonly tasks: readonly TaskEntry[] | undefined;
}

/** The heading's words: how many tools were listed just now, that they are being listed, or that they cannot be. */
function toolsNote(state: ConnectionState, count: number) {
  if (state.state === "broken") {
    return "Tools can’t be listed until it works.";
  }
  if (state.state === "checking") {
    return "Checking it and listing its tools.";
  }
  if (state.state === "unknown") {
    return "";
  }
  return String(count) + (count === 1 ? " tool." : " tools.") + " Listed from the server just now.";
}

/** Who calls a tool: the tasks that bind it, or that none does, once the tasks are read. */
const usersText = (tasks: readonly TaskEntry[] | undefined, tool: string) =>
  tasks === undefined ? "" : toolUsers(tasks, tool).join(", ") || "Not granted to any task";

/**
 * The tools a working connection lists, as the design's panel draws them: each by its full name, whether it reads or
 * writes, which tasks bind it, and its input and output in brief. A tool writes unless its contract says it only
 * reads. A tool listed with a contract that cannot be compiled is named as one that cannot be used.
 */
export function ConnectionTools({ name, state, contracts, tasks }: Props) {
  const working = state.state === "working" && contracts !== undefined;
  const tools = working ? connectionTools(contracts, name) : [];
  const unusable = working ? unusableTools(contracts, name) : [];
  return (
    <Panel aria-labelledby="connection-tools">
      <div className="flex items-baseline gap-2.5">
        <PanelTitle id="connection-tools">Tools</PanelTitle>
        <Help>{toolsNote(state, tools.length)}</Help>
      </div>
      {tools.map(tool => (
        <div key={tool.name} className="flex flex-col gap-1.5 border-t border-hairline py-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono text-[12.5px] font-semibold">{tool.name}</span>
            <Chip icon={readsOnly(tool) ? "read" : "write"} className="[&>svg]:size-3">
              {readsOnly(tool) ? "Reads" : "Writes"}
            </Chip>
            <Help className="flex-1">{usersText(tasks, tool.name)}</Help>
          </div>
          <div className="font-mono text-[12px] text-ink-2">
            input {signature(tool.input)}
            <br />
            output {signature(tool.output)}
          </div>
        </div>
      ))}
      {unusable.map(tool => (
        <div key={tool} className="flex flex-wrap items-center gap-2.5 border-t border-hairline py-2">
          <span className="font-mono text-[12.5px] font-semibold">{tool}</span>
          <Help className="flex-1">Cannot be used</Help>
        </div>
      ))}
    </Panel>
  );
}
