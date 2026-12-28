import { useId } from "react";

import { ConsoleButton } from "../controls/button.js";

interface Props {
  readonly words: { readonly title: string; readonly body: string };
  /** The risk button's label. */
  readonly label: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly className?: string;
}

/** The question before a revert, in red, as the console asks before it deletes: the revert, or Cancel. */
export function RevertConfirm({ words, label, onConfirm, onCancel, className }: Props) {
  const id = useId();
  return (
    <div
      role="alertdialog"
      aria-labelledby={id}
      className={"flex flex-col gap-2 rounded-md border-[1.5px] border-bad bg-card p-2.5 " + (className ?? "")}
    >
      <strong id={id}>{words.title}</strong>
      <span>{words.body}</span>
      <div className="flex gap-2">
        <ConsoleButton look="risk" autoFocus onClick={onConfirm}>
          {label}
        </ConsoleButton>
        <ConsoleButton onClick={onCancel}>Cancel</ConsoleButton>
      </div>
    </div>
  );
}
