import { useRef, useState } from "react";

import type { CaseVersion } from "@quasit/api/internal";

import { NotKnown } from "../../draft/not-known.js";
import { RevertConfirm } from "../../draft/revert-confirm.js";
import { counted } from "../../draft/words.js";
import { CommandButton } from "../../run/header.js";
import { commandOf } from "../../saved/command.js";
import { draft } from "../../saved/members.js";
import type { Names } from "../names.js";
import type { ReviewOpen } from "../opened/store.js";

import { brokenCases, removeAction, removeCases } from "./remove.js";

interface Props {
  readonly open: ReviewOpen;
  readonly names: Names;
}

/**
 * Where the check finds a fault in saved cases, the button that removes them, as no other screen has them. Why they were
 * not removed stands also once the draft is another one, which has no button.
 */
export function RemoveBrokenCases({ open, names }: Props) {
  const command = commandOf(removeAction);
  const isBusy = command.useSnapshot() !== "idle";
  const [refusal, setRefusal] = useState<string>();
  const cases = brokenCases(open, draft.useSnapshot().value);
  const remove = async () => {
    setRefusal(undefined);
    setRefusal(await removeCases(cases));
  };
  return (
    <>
      {cases.length > 0 && <RemoveButton {...{ cases, names, isBusy }} onRemove={() => void remove()} />}
      <NotKnown command={command} what="the saved test cases were removed" />
      {refusal !== undefined && (
        <span role="alert" className="text-bad">
          {refusal}
        </span>
      )}
    </>
  );
}

interface ButtonProps extends Pick<Props, "names"> {
  readonly cases: readonly CaseVersion[];
  readonly isBusy: boolean;
  readonly onRemove: () => void;
}

/** The button, and the question that it asks first, which gives the focus back to it. */
function RemoveButton({ cases, names, isBusy, onRemove }: ButtonProps) {
  const [isAsking, setIsAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    button.current?.focus();
    setIsAsking(false);
  };
  const title = "Remove " + counted(cases.length, "saved test case") + " from the draft?";
  const named = cases.map(({ caseId }) => names.case(caseId)).join(", ");
  return (
    <>
      <CommandButton
        ref={button}
        look="danger"
        className="self-start"
        isInert={isBusy || isAsking}
        onPress={() => {
          setIsAsking(true);
        }}
      >
        Remove these saved test cases…
      </CommandButton>
      {isAsking && (
        <RevertConfirm
          className="[overflow-wrap:anywhere]"
          words={{ title, body: named + ". One that was never published is lost." }}
          label="Remove"
          onConfirm={() => {
            close();
            onRemove();
          }}
          onCancel={close}
        />
      )}
    </>
  );
}
