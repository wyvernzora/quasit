import { useState } from "react";

import type { RunAnswer } from "../../../api/client.js";
import { ConsoleButton } from "../../../controls/button.js";
import { Icon } from "../../../controls/icon.js";
import { useDraftState } from "../../../draft/store.js";
import type { TaskEntry } from "../../../tasks/entries.js";
import type { TestResult } from "../store.js";

import { SaveForm } from "./form.js";
import { defaultName } from "./names.js";
import { saveOffer } from "./offer.js";
import type { NamedTest } from "./save.js";

interface Props {
  readonly task: TaskEntry;
  readonly tests: readonly TestResult[];
  /** The tests compared, by their numbers, of which one is missing while there is only one. */
  readonly compared: readonly (number | undefined)[];
  readonly answers: ReadonlyMap<string, RunAnswer>;
}

/**
 * The button that saves the tests compared, or the only one, as cases, and the form it opens for the tests offered
 * then; nothing for a task whose files are not listed or while no draft is read, as on a server that keeps none.
 */
export function SaveTests({ task, tests, compared, answers }: Props) {
  const { status, files } = useDraftState();
  // The button takes the focus back from the form once it is `closed`, and never on arrival.
  const [form, setForm] = useState<"initial" | "closed" | readonly NamedTest[]>("initial");
  if (task.path === undefined || status !== "read") {
    return null;
  }
  if (typeof form !== "string") {
    const onClose = () => {
      setForm("closed");
    };
    return <SaveForm path={task.path} opened={form} draftHolds={files.size > 0} onClose={onClose} />;
  }
  const { saveable, label, off } = saveOffer(compared, tests, answers);
  return (
    <ConsoleButton
      look="draft"
      className="self-start"
      autoFocus={form === "closed"}
      disabled={off !== undefined}
      title={off}
      onClick={() => {
        setForm(saveable.map(test => ({ ...test, name: defaultName(task.name, test.n) })));
      }}
    >
      <Icon name="draft" />
      {label}
    </ConsoleButton>
  );
}
