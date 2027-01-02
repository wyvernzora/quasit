import { useMemo, useRef, useState } from "react";

import type { ToldRun } from "@quasit/api/internal";

import { createCase, saveAction } from "../../cases/edits.js";
import { type MadeCase, madeCase } from "../../cases/made.js";
import { control, FormField, invalid } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { useSay } from "../../controls/toast.js";
import { NotKnown } from "../../draft/not-known.js";
import { CommandButton } from "../../run/header.js";
import { commandOf } from "../../saved/command.js";
import { draft } from "../../saved/members.js";
import { shortName } from "../../tasks/sets.js";
import type { TestResult } from "../test-panel/store.js";

interface Props {
  readonly taskId: string;
  readonly test: TestResult | undefined;
  readonly told: ToldRun | undefined;
}

/** The test that is being saved, which stays the same one if another is chosen meanwhile. */
interface Saving {
  readonly n: number;
  readonly made: MadeCase;
  readonly name: string;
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

const notKnown = "the change to the cases of this task was saved";

/** Under a test that succeeded, the button that saves it as a case of its task, or why none can be made of it. */
export function SaveTest({ taskId, test, told }: Props) {
  const [saving, setSaving] = useState<Saving>();
  const button = useRef<HTMLButtonElement>(null);
  const offer = useMemo(() => offerOf(test, told), [test, told]);
  const made = offer?.made;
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
            setSaving({ n: offer.n, made, name: freeName(taskId, offer.n) });
          }}
        >
          <Icon name="draft" />
          Save test {offer.n} as a case
        </CommandButton>
      )}
      {saving && (
        <SaveForm
          {...{ taskId, saving }}
          onName={name => {
            setSaving({ ...saving, name });
          }}
          onClose={() => {
            button.current?.focus();
            setSaving(undefined);
          }}
        />
      )}
      <NotKnown command={commandOf(saveAction(taskId))} what={notKnown} />
    </>
  );
}

interface FormProps {
  readonly taskId: string;
  readonly saving: Saving;
  readonly onName: (name: string) => void;
  readonly onClose: () => void;
}

/** Saves the case. What was typed stays until the draft has it, and for as long as nobody knows that. */
function useSave({ taskId, saving: { made, name }, onClose }: Omit<FormProps, "onName">) {
  const say = useSay();
  const [refusal, setRefusal] = useState<string>();
  const [isSending, setIsSending] = useState(false);
  const save = async () => {
    setRefusal(undefined);
    setIsSending(true);
    const ending = await createCase(taskId, name, made);
    setIsSending(false);
    if (ending === "saved") {
      say("Saved the case " + name + " to the draft.", "draft");
      onClose();
    } else {
      setRefusal(ending?.refusal);
    }
  };
  return { refusal, isSending, save };
}

/** The name of the new case. */
function SaveForm({ taskId, saving, onName, onClose }: FormProps) {
  const { refusal, isSending, save } = useSave({ taskId, saving, onClose });
  const { n, name } = saving;
  return (
    <form
      aria-label={"Save test " + String(n) + " as a case"}
      className="flex flex-col gap-2 rounded-md border bg-card p-2.5"
      onSubmit={event => {
        event.preventDefault();
        if (!isSending) {
          void save();
        }
      }}
    >
      <FormField name="case-name" label={"Name of the case of test " + String(n)} help={caseHelp} error={refusal}>
        <input
          {...invalid("case-name", refusal)}
          className={control}
          autoFocus
          required
          readOnly={isSending}
          maxLength={120}
          value={name}
          onChange={event => {
            onName(event.target.value);
          }}
        />
      </FormField>
      {formButtons(isSending, onClose)}
    </form>
  );
}

const caseHelp = "It keeps the input, the output as what is expected, and the recorded answers.";

const formButtons = (isSending: boolean, onClose: () => void) => (
  <div className="flex gap-2">
    <CommandButton type="submit" look="draft" isInert={isSending}>
      {isSending ? "Saving" : "Save case"}
    </CommandButton>
    <CommandButton type="button" isInert={isSending} onPress={onClose}>
      Cancel
    </CommandButton>
  </div>
);
