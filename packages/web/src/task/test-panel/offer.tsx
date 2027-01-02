import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";

import { focusMode } from "./call-controls.js";
import { leftText, offerHelp, offerLabel } from "./pins.js";

interface Props {
  readonly from: string;
  /** The targets the offer pins, none when every one is pinned or none was recorded. */
  readonly targets: readonly string[];
  /** What the run or the case calls that is nothing the task can call now, by name. */
  readonly left: readonly string[];
  readonly onPin: (targets: readonly string[]) => void;
}

/** The offer over the rows to pin what a run or a case answers at once, as the design draws it on a blue tint. */
export function TestOffer({ from, targets, left, onPin }: Props) {
  if (targets.length === 0 && left.length === 0) {
    return null;
  }
  return (
    <div className="mb-1.5 flex flex-col gap-1.5 rounded-md bg-selected px-2.5 py-2">
      {targets.length > 0 && (
        <>
          <ConsoleButton
            look="goOutline"
            small
            className="self-start"
            onClick={event => {
              focusMode(event.currentTarget, targets);
              onPin(targets);
            }}
          >
            <Icon name="pinned" />
            {offerLabel(targets.length)}
          </ConsoleButton>
          <Help>{offerHelp(from)}</Help>
        </>
      )}
      {left.length > 0 && <Help>{leftText(left)}</Help>}
    </div>
  );
}
