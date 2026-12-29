import { type SubmitEvent, useState } from "react";

import { ConsoleButton } from "../../../controls/button.js";
import { control, FormField, invalid } from "../../../controls/form.js";
import { Help } from "../../../controls/panel.js";
import { useSay } from "../../../controls/toast.js";
import { useMounted } from "../../../reads/use-mounted.js";

import { saveText } from "./offer.js";
import { type NamedTest, saveCases } from "./save.js";

interface Props {
  /** The directory of the task, whose `cases/` the files go into. */
  readonly path: string;
  /** The tests to save as the form opens, each with the name its field starts with. */
  readonly opened: readonly NamedTest[];
  readonly draftHolds: boolean;
  readonly onClose: () => void;
}

/** The form that names the case of each test and saves them into the draft, which stays open when they are refused. */
export function SaveForm({ path, opened, draftHolds, onClose }: Props) {
  const [tests, setTests] = useState(opened);
  const { refusal, faults, save, forget } = useSave(path, onClose);
  const empty = tests.some(({ name }) => name.trim() === "");
  const rename = (n: number, name: string) => {
    setTests(tests.map(test => (test.n === n ? { ...test, name } : test)));
    forget();
  };
  return (
    <form
      className="flex flex-col gap-2 rounded-md border-[1.5px] border-dashed border-draft bg-card p-2.5"
      onSubmit={(event: SubmitEvent) => {
        event.preventDefault();
        save(tests.map(test => ({ ...test, name: test.name.trim() })));
      }}
    >
      <strong>Save as cases</strong>
      <Help>{saveText(draftHolds)}</Help>
      {tests.map((test, index) => nameField({ test, first: index === 0, fault: faults?.get(test.n), rename }))}
      {refusal !== undefined && (
        <p role="alert" className="text-bad">
          {refusal}
        </p>
      )}
      <div className="flex gap-2">
        <ConsoleButton type="submit" look="draft" className="bg-draft-fill" disabled={empty}>
          Save to draft
        </ConsoleButton>
        <ConsoleButton type="button" onClick={onClose}>
          Cancel
        </ConsoleButton>
      </div>
    </form>
  );
}

interface NameField {
  readonly test: NamedTest;
  readonly first: boolean;
  /** Why the test cannot be made a case. */
  readonly fault: string | undefined;
  readonly rename: (n: number, name: string) => void;
}

function nameField({ test: { n, name }, first, fault, rename }: NameField) {
  const key = "case-name-" + String(n);
  const error = name.trim() === "" ? "Enter a name." : fault;
  return (
    <FormField key={n} name={key} label={"Name for test " + String(n)} error={error}>
      <input
        type="text"
        autoFocus={first}
        autoComplete="off"
        className={control}
        {...invalid(key, error)}
        value={name}
        onChange={event => {
          rename(n, event.target.value);
        }}
      />
    </FormField>
  );
}

/**
 * How to save, one save at a time, which closes the form once stored, and why the last was refused until that is
 * forgotten. A form that is gone by then, as when it was cancelled or another test ran, says so in a toast.
 */
function useSave(path: string, onClose: () => void) {
  const say = useSay();
  const mounted = useMounted();
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<{ refusal?: string; faults?: ReadonlyMap<number, string> }>({});
  const save = async (tests: readonly NamedTest[]) => {
    if (saving) {
      return;
    }
    setSaving(true);
    setRefused({});
    const saved = await saveCases(path, tests);
    setSaving(false);
    if ("news" in saved) {
      say(saved.news, "draft");
      if (mounted.current) {
        onClose();
      }
    } else if (mounted.current) {
      setRefused(saved);
    } else {
      say("refusal" in saved ? saved.refusal : [...saved.faults.values()].join(" "), "info");
    }
  };
  const forget = () => {
    setRefused({});
  };
  return { ...refused, save: (tests: readonly NamedTest[]) => void save(tests), forget };
}
