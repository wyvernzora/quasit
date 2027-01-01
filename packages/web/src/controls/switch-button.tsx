import { cn } from "../components/ui/utils.js";

interface Props {
  readonly on: boolean;
  /** What the switch does when pressed, such as "Switch daily-digest off". */
  readonly label: string;
  readonly disabled?: boolean;
  /** Whether it cannot be pressed for now. It looks disabled, and keeps the focus. */
  readonly isWaiting?: boolean;
  readonly onToggle: () => void;
}

/** The design's switch: a pill with a knob, filled in ink when on, and its state beside it as a word. */
export function SwitchButton({ on, label, disabled = false, isWaiting = false, onToggle }: Props) {
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        aria-disabled={isWaiting}
        onClick={onToggle}
        className={cn(
          "relative h-[22px] w-10 flex-none rounded-[11px] border-[1.5px] p-0 disabled:cursor-not-allowed",
          on ? "border-now bg-now" : "border-muted-foreground bg-card",
          isWaiting && "cursor-not-allowed border-disabled-border bg-disabled",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 size-[15px] rounded-full",
            on ? "left-5 bg-now-foreground" : "left-0.5 bg-muted-foreground",
          )}
        />
      </button>
      <span className="font-semibold">{on ? "On" : "Off"}</span>
    </span>
  );
}
