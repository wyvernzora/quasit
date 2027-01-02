import { modes as looks } from "../../run/call-extras.js";
import { cn } from "../../components/ui/utils.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { NotKnown } from "../../run/commands-view.js";
import { CommandButton } from "../../run/header.js";
import { commandOf } from "../../saved/command.js";

import type { TestMode } from "./modes.js";
import type { Plan } from "./run.js";
import { startAction } from "./start.js";
import { useTests } from "./store.js";

interface Props {
  readonly taskId: string;
  readonly plan: Plan;
  readonly onRun: () => void;
}

const order: readonly TestMode[] = ["live", "pinned", "mocked", "refused"];

/**
 * The test panel's footer, which stays in view as the panel scrolls: the rows in each mode, the run button, in the
 * risk style when the test writes for real, the note on what it will call or why it cannot run, how to run it from the
 * keyboard, and why the last test was not started or that nobody knows whether it was. How a start gets on is told to a
 * screen reader in a region of its own, and its end by the toast.
 */
export function TestFooter({ taskId, plan, onRun }: Props) {
  const {
    starting,
    refusal,
    tests: [newest],
  } = useTests(taskId);
  return (
    <div className="sticky bottom-[-16px] flex flex-col gap-2 border-t-[1.5px] border-foreground bg-muted pt-2.5 pb-3">
      <div className="flex flex-wrap gap-2.5">
        {order.map(mode => (
          <span
            key={mode}
            className={cn("inline-flex items-center gap-1.5 text-[12.5px] font-semibold", looks[mode].tone)}
          >
            <Icon name={looks[mode].icon} />
            {String(plan.counts[mode])} {mode}
          </span>
        ))}
      </div>
      <div className="flex items-center gap-2.5">
        <CommandButton look={plan.risk ? "risk" : "go"} className="min-h-10" isInert={plan.disabled} onPress={onRun}>
          <Icon name="play" />
          {plan.label}
        </CommandButton>
        <Help className={cn("flex-1", plan.warn && "text-warn")}>{plan.note}</Help>
      </div>
      <p role="status" className="sr-only">
        {starting ? plan.note : newest && "The last test started is test " + String(newest.n) + "."}
      </p>
      {refusal !== undefined && (
        <p role="alert" className="text-bad">
          {refusal}
        </p>
      )}
      <NotKnown what="the test was started. Look for it in Runs" command={commandOf(startAction(taskId))} />
      <Help>Ctrl or ⌘ Enter runs it. A test is recorded as a run.</Help>
    </div>
  );
}
