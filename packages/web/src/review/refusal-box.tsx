import { useRef } from "react";

import { Icon } from "../controls/icon.js";

import type { Refusal } from "./flight/store.js";
import { useFlightFocus } from "./flight/use-focus.js";

/** Why the server refused to publish, in red. It takes the focus as it appears, and Escape does not clear it. */
export function RefusalBox({ refusal }: { readonly refusal: Refusal }) {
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
        Publish refused
      </strong>
      <span>{refusal.text}</span>
    </div>
  );
}
