import { callKind, callName, outcomeLine } from "../trace/call-facts.js";
import { callTime, timingBar } from "../trace/timing.js";
import { cn } from "../components/ui/utils.js";
import { Icon } from "../controls/icon.js";
import { statusLook } from "../runs/status.js";
import type { Call } from "../trace/call-tree.js";

interface Props {
  readonly call: Call;
  readonly depth: number;
  readonly root: Call;
  /** How long the run spans in the timing track, in ms. */
  readonly span: number;
  readonly now: number;
  /** It is then also the one row of the tree that takes the focus from Tab. */
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly place: (element: HTMLButtonElement | null) => void;
}

/** The amber chip of a call that may have changed something, though no result says so. */
function UncertainChip() {
  return (
    <span className="inline-flex items-center gap-[5px] rounded-sm border border-current px-1.5 text-[12.5px] font-semibold whitespace-nowrap text-warn">
      <Icon name="write" className="size-3" />
      effect not known
    </span>
  );
}

function headLine(call: Call, look: ReturnType<typeof statusLook>, now: number) {
  return (
    <span className="flex items-center gap-2">
      <Icon name={look.icon} className={look.tone} />
      <Icon name={callKind(call)} className="text-muted-foreground" />
      <span className="font-mono text-[12.5px] font-semibold" title={call.name}>
        {callName(call)}
      </span>
      {call.uncertainEffect && <UncertainChip />}
      <span className={cn("text-[12.5px] font-semibold", look.tone)}>{look.word}</span>
      <span className="flex-1" />
      <span className="text-[12.5px] text-muted-foreground">{callTime(call, now)}</span>
    </span>
  );
}

function outcomeWithBar(call: Call, bar: ReturnType<typeof timingBar>) {
  return (
    <span className="flex items-center gap-2 pl-6">
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">{outcomeLine(call)}</span>
      <span aria-hidden="true" className="relative h-1.5 w-[90px] flex-none rounded-[3px] bg-hairline">
        <span
          className="absolute inset-y-0 rounded-[3px] bg-muted-foreground"
          style={{ left: `${String(bar.left)}%`, width: `${String(bar.width)}%` }}
        />
      </span>
    </span>
  );
}

/**
 * One call of the tree as the design draws it: its status, what it targets and its name, whether its effect is not
 * known, the status word and how long it took; under it its output in brief or how it failed, and a bar of when it ran
 * in the run.
 */
export function CallTreeRow({ call, depth, root, now, span, selected, onSelect, place }: Props) {
  const look = statusLook(call.status);
  const bar = timingBar(call, root, now, span);
  return (
    <button
      ref={place}
      data-row
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      onClick={onSelect}
      style={{ paddingLeft: 8 + depth * 18 }}
      className={cn(
        "flex min-h-[34px] w-full flex-col items-stretch gap-[3px] rounded-[5px] py-1.5 pr-2 text-left hover:bg-accent",
        selected && "bg-selected shadow-[inset_0_0_0_1.5px_var(--ring)] hover:bg-selected",
      )}
    >
      {headLine(call, look, now)}
      {outcomeWithBar(call, bar)}
    </button>
  );
}
