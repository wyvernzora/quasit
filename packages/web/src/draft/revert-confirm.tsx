import { type ReactNode, useEffect, useId, useRef } from "react";

import { ConsoleButton } from "../controls/button.js";
import { CommandButton } from "../run/header.js";

interface PartsProps {
  /** The ID that the title gets, by which the question is called. */
  readonly id: string;
  readonly words: { readonly title: string; readonly body: string };
  /** The label of the button that goes on, in red unless what it does loses nothing. */
  readonly label: string;
  readonly look?: "risk" | "draft";
  /** Whether the button that goes on does nothing now. */
  readonly isInert?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  /** What stands between the words and the buttons. */
  readonly children?: ReactNode;
}

/** What a question before a revert shows: the words, and the revert, which has the focus at first, or Cancel. */
export function RevertParts(props: PartsProps) {
  const { id, words, label, look = "risk", isInert = false, onConfirm, onCancel, children } = props;
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <>
      <strong id={id}>{words.title}</strong>
      <span>{words.body}</span>
      {children}
      <div className="flex gap-2">
        <CommandButton ref={first} look={look} isInert={isInert} onPress={onConfirm}>
          {label}
        </CommandButton>
        <ConsoleButton onClick={onCancel}>Cancel</ConsoleButton>
      </div>
    </>
  );
}

type Props = Omit<PartsProps, "id" | "children"> & { readonly className?: string };

/** The question before a revert, in red, as the console asks before it deletes: the revert, or Cancel. */
export function RevertConfirm({ className, ...parts }: Props) {
  const id = useId();
  return (
    <div
      role="alertdialog"
      aria-labelledby={id}
      className={"flex flex-col gap-2 rounded-md border-[1.5px] border-bad bg-card p-2.5 " + (className ?? "")}
    >
      <RevertParts id={id} {...parts} />
    </div>
  );
}
