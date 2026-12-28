import type { FilesAnswer } from "../api/client.js";
import type { CheckAnswer } from "../api/check.js";

import type { Answer } from "./answers.js";
import { CheckPanel } from "./check-panel.js";
import { ContractsPanel } from "./contracts-panel.js";
import type { Sent } from "./overlay.js";
import { SavePanel } from "./save-panel.js";
import { type TestPlan, TestPanel } from "./test-panel.js";

interface Aside {
  readonly note: string | undefined;
  readonly files: FilesAnswer | undefined;
  readonly changed: Sent | undefined;
  readonly unsaved: string | undefined;
  readonly saved: (answer: FilesAnswer, written: Sent) => void;
  readonly blocked: string | undefined;
  readonly checked: CheckAnswer | undefined;
  readonly setChecked: (answer: CheckAnswer) => void;
  readonly open: (path: string, line?: number) => void;
  readonly task: string | undefined;
  readonly plan: TestPlan;
  readonly setPlan: (plan: TestPlan) => void;
  readonly onAnswer: (target: string, answer: Answer) => void;
}

/** The editor's side: the conflict note, then save, check and test run of the changes, and the tools. */
export function editorAside({
  note,
  files,
  changed,
  unsaved,
  saved,
  blocked,
  checked,
  setChecked,
  open,
  ...test
}: Aside) {
  return (
    <aside>
      {note && <p className="note conflict">{note}</p>}
      <SavePanel files={files} overlay={changed} blocked={unsaved} onSaved={saved} />
      <CheckPanel
        overlay={changed}
        blocked={blocked}
        checked={checked}
        onChecked={setChecked}
        onOpen={diagnostic => {
          open(diagnostic.file, diagnostic.line);
        }}
      />
      <TestPanel
        task={test.task}
        plan={test.plan}
        setPlan={test.setPlan}
        overlay={changed}
        blocked={blocked}
        onAnswer={test.onAnswer}
      />
      <ContractsPanel />
    </aside>
  );
}
