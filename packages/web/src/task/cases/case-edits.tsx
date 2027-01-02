import { useRef, useState } from "react";

import type { CaseVersion } from "@quasit/api/internal";

import { deleteCase, renameCase, saveAction } from "../../cases/edits.js";
import { useSay } from "../../controls/toast.js";
import { RevertConfirm } from "../../draft/revert-confirm.js";
import { CommandButton } from "../../run/header.js";
import { commandOf } from "../../saved/command.js";
import { live } from "../../saved/members.js";
import { isDraftShown } from "../../saved/pending.js";

import { NameForm } from "./name-form.js";

type Edit = "rename" | "delete";

/** The buttons that rename and delete a case, and what either asks. It edits the version that it was pressed for. */
export function CaseEdits({ version }: { readonly version: CaseVersion }) {
  const [asked, setAsked] = useState<{ readonly edit: Edit; readonly seen: CaseVersion }>();
  const buttons = useRef<Partial<Record<Edit, HTMLButtonElement | null>>>({});
  const isBusy = commandOf(saveAction(version.taskId)).useSnapshot() !== "idle";
  const close = () => {
    buttons.current[asked?.edit ?? "rename"]?.focus();
    setAsked(undefined);
  };
  return (
    <>
      {(["rename", "delete"] as const).map(edit => (
        <CommandButton
          key={edit}
          small
          ref={button => {
            buttons.current[edit] = button;
          }}
          look={edit === "delete" ? "danger" : "plain"}
          aria-label={(edit === "delete" ? "Delete case " : "Rename case ") + version.name}
          isInert={isBusy || asked !== undefined}
          onPress={() => {
            setAsked({ edit, seen: version });
          }}
        >
          {edit === "delete" ? "Delete" : "Rename"}
        </CommandButton>
      ))}
      {asked?.edit === "rename" && <Rename seen={asked.seen} onClose={close} />}
      {asked?.edit === "delete" && <Delete seen={asked.seen} onClose={close} />}
    </>
  );
}

function Rename({ seen, onClose }: { readonly seen: CaseVersion; readonly onClose: () => void }) {
  const say = useSay();
  return (
    <NameForm
      title={"Rename case " + seen.name}
      label="New name"
      initial={seen.name}
      submit="Rename"
      send={name => (name === seen.name ? Promise.resolve("saved") : renameCase(seen, name))}
      onSaved={name => {
        say("The case is called " + name + " in the draft.", "draft");
        onClose();
      }}
      onCancel={onClose}
    />
  );
}

/** The focus of a row that is gone goes to the tab, unless the user took it elsewhere. */
function focusTab() {
  if (document.activeElement === document.body) {
    document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }
}

/** Asks before it deletes, and says what came of that, be it after the row is gone. */
function Delete({ seen, onClose }: { readonly seen: CaseVersion; readonly onClose: () => void }) {
  const say = useSay();
  const isPublished = live.useSnapshot().value?.cases.some(({ caseId }) => caseId === seen.caseId);
  const remove = async () => {
    onClose();
    const ending = await deleteCase(seen);
    if (ending === "saved") {
      say("Deleted the case " + seen.name + " from the draft.", "draft");
      // Only once the row is drawn no more.
      await isDraftShown();
      setTimeout(focusTab);
    } else if (ending) {
      say(ending.refusal, "info");
    }
  };
  const body = isPublished
    ? "It goes from the draft now, and from what is published once the draft is published."
    : "Unless it was published, it cannot be had back.";
  return (
    <RevertConfirm
      className="basis-full"
      words={{ title: "Delete the case " + seen.name + "?", body }}
      label="Delete case"
      onConfirm={() => void remove()}
      onCancel={onClose}
    />
  );
}
