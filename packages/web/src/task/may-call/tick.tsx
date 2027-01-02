import type { ComponentProps } from "react";

interface Props extends Pick<ComponentProps<"input">, "aria-label" | "disabled"> {
  readonly isOn: boolean;
  /** Whether it is on for some of what it stands for. */
  readonly isSome?: boolean;
  readonly onTick: () => void;
}

/** A tick that goes into the draft. */
export const Tick = ({ isOn, isSome = false, onTick, ...props }: Props) => (
  <input
    {...props}
    ref={input => {
      if (input) {
        input.indeterminate = isSome && !isOn;
      }
    }}
    type="checkbox"
    className="size-[18px] flex-none accent-draft"
    checked={isOn}
    onChange={({ nativeEvent }) => {
      // The second click of a double click would land on what moved up into the place of a row that is gone.
      if ((nativeEvent as MouseEvent).detail < 2) {
        onTick();
      }
    }}
  />
);
