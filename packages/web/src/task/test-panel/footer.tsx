import { modes as looks } from "../../run/call-extras.js";
import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { loadDraft, retry } from "../../draft/store.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";

import type { TestMode } from "./modes.js";
import type { testPlan } from "./run.js";

interface Props {
  readonly plan: ReturnType<typeof testPlan>;
  /** How many rows the run can reach in each mode. */
  readonly counts: Readonly<Record<TestMode, number>>;
  /** Why the server refused the last test, until the next is started. */
  readonly refusal: string | undefined;
  readonly onRun: () => void;
}

const order: readonly TestMode[] = ["live", "pinned", "mocked", "refused"];

/**
 * The test panel's footer, which stays in view as the panel scrolls: the rows in each mode, the run button, in the
 * risk style when the test writes for real, the note on what it will call or why it cannot run, with Try again for a
 * draft that could not be read or saved, how to run it from
 * the keyboard, and why the server refused the last test.
 */
export function TestFooter({ plan, counts, refusal, onRun }: Props) {
  return (
    <div className="sticky bottom-[-16px] flex flex-col gap-2 border-t-[1.5px] border-foreground bg-muted pt-2.5 pb-3">
      <div className="flex flex-wrap gap-2.5">
        {order.map(mode => (
          <span
            key={mode}
            className={cn("inline-flex items-center gap-1.5 text-[12.5px] font-semibold", looks[mode].tone)}
          >
            <Icon name={looks[mode].icon} />
            {String(counts[mode])} {mode}
          </span>
        ))}
      </div>
      <div className="flex items-center gap-2.5">
        <ConsoleButton look={plan.risk ? "risk" : "go"} className="min-h-10" disabled={plan.disabled} onClick={onRun}>
          <Icon name="play" />
          {plan.label}
        </ConsoleButton>
        <Help className={cn("flex-1", plan.warn && "text-warn")}>{plan.note}</Help>
        {plan.retry !== undefined && (
          <ConsoleButton small onClick={plan.retry === "draft failed" ? () => void loadDraft() : retry}>
            Try again
          </ConsoleButton>
        )}
      </div>
      {refusal !== undefined && (
        <p role="alert" className="text-bad">
          {refusal}
        </p>
      )}
      <Help>Ctrl or ⌘ Enter runs it. A test is recorded as a run.</Help>
    </div>
  );
}
