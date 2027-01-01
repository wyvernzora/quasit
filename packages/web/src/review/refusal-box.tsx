import { type ReactNode, useRef } from "react";

import { Icon } from "../controls/icon.js";

import { useFlightFocus } from "./flight/use-focus.js";
import type { Refusal } from "./refusals.js";

interface Props {
  readonly refusal: Refusal;
  /** What can resolve it. */
  readonly children?: ReactNode;
}

/**
 * Why nothing was published or can be, in red. It takes the focus after a publish, and Escape does not clear it.
 */
export function RefusalBox({ refusal, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useFlightFocus("refusal", box);
  return (
    <div
      ref={box}
      role="alert"
      tabIndex={-1}
      className="flex flex-col gap-2 rounded-md border-[1.5px] border-bad bg-bad-fill p-2.5 [overflow-wrap:anywhere]"
    >
      <strong className="flex items-center gap-1.5 font-semibold text-bad">
        <Icon name="failed" />
        {refusal.title}
      </strong>
      <span>{refusal.text}</span>
      {children}
    </div>
  );
}
