import { useMemo, useRef, useState } from "react";

import type { ToldRun } from "@quasit/api/internal";

import { changeText, createCase, saveAction } from "../../cases/edits.js";
import { type MadeCase, madeCase } from "../../cases/made.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { useSay } from "../../controls/toast.js";
import { NotKnown } from "../../draft/not-known.js";
import { CommandButton } from "../../run/header.js";
import { commandOf } from "../../saved/command.js";
import { draft } from "../../saved/members.js";
import { shortName } from "../../tasks/sets.js";
import type { TestResult } from "../test-panel/store.js";

import { NameForm } from "./name-form.js";

interface Props {
  readonly taskId: string;
  readonly test: TestResult | undefined;
  readonly told: ToldRun | undefined;
}

/** The test that is being saved, which stays the same one if another is chosen meanwhile. */
interface Saving {
  readonly n: number;
  readonly made: MadeCase;
}

/** A name that no case of the task has in the draft. */
function freeName(taskId: string, n: number) {
  const { tasks, cases } = draft.snapshot().value ?? {};
  const taken = new Set(cases?.filter(one => one.taskId === taskId).map(({ name }) => name));
  const wanted = shortName(tasks?.get(taskId)?.name ?? "") + " test " + String(n);
  const names = [wanted, ...Array.from(taken, (_, index) => wanted + " " + String(index + 2))];
  return names.find(name => !taken.has(name)) ?? wanted;
}

/** What can be saved of a test, once it succeeded. */
const offerOf = (test: TestResult | undefined, told: ToldRun | undefined) =>
  test && told?.run.status === "succeeded" ? { n: test.n, made: madeCase(told, test.answers) } : undefined;

/** Under a test that succeeded, the button that saves it as a case of its task, or why none can be made of it. */
export function SaveTest({ taskId, test, told }: Props) {
  const [saving, setSaving] = useState<Saving>();
  const button = useRef<HTMLButtonElement>(null);
  const offer = useMemo(() => offerOf(test, told), [test, told]);
  const made = offer?.made;
  const close = () => {
    button.current?.focus();
    setSaving(undefined);
  };
  return (
    <>
      {made && "fault" in made && <Help>{made.fault}</Help>}
      {made && !("fault" in made) && (
        <CommandButton
          ref={button}
          look="draft"
          className="self-start"
          isInert={saving !== undefined}
          onPress={() => {
            setSaving({ n: offer.n, made });
          }}
        >
          <Icon name="draft" />
          Save test {offer.n} as a case
        </CommandButton>
      )}
      {saving && <SaveForm {...{ taskId, saving }} onClose={close} />}
      <NotKnown command={commandOf(saveAction(taskId))} what={changeText} />
    </>
  );
}

interface FormProps {
  readonly taskId: string;
  readonly saving: Saving;
  readonly onClose: () => void;
}

function SaveForm({ taskId, saving: { n, made }, onClose }: FormProps) {
  const say = useSay();
  return (
    <NameForm
      title={"Save test " + String(n) + " as a case"}
      label={"Name of the case of test " + String(n)}
      help="It keeps the input, the output as what is expected, and the recorded answers."
      initial={freeName(taskId, n)}
      submit="Save case"
      send={name => createCase(taskId, name, made)}
      onSaved={name => {
        say("Saved the case " + name + " to the draft.", "draft");
        onClose();
      }}
      onCancel={onClose}
    />
  );
}
