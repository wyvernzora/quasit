import { Icon } from "../../controls/icon.js";
import { useHeldText } from "../../saved/held.js";

/** That the server carries out no run, over what would start some. Nothing while it does. */
export function HeldNote() {
  const text = useHeldText();
  return (
    text !== undefined && (
      <p className="flex items-start gap-2 rounded-lg border-[1.5px] border-warn-border bg-warn-fill px-4 py-3">
        <Icon name="broken" className="mt-0.5 flex-none text-warn" />
        <span className="max-w-[90ch]">{text}</span>
      </p>
    )
  );
}
