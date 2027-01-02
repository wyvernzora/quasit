import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { ConsoleButton } from "../../controls/button.js";
import { useLeave } from "../../controls/dialog.js";
import { fieldId } from "../../controls/field-id.js";
import { FieldError } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { errorsOf } from "../../draft/findings.js";
import type { ToolSet } from "../grant-tool/sets.js";
import { readTools } from "../grant-tool/tools.js";
import type { TaskView } from "../view.js";

import type { SetBox } from "./boxes.js";
import { ToolDrawer } from "./drawer.js";
import { useMayCall } from "./reads.js";
import { ToolSetBox } from "./set-box.js";

const boxId = (set: ToolSet | undefined) => fieldId("set/" + (set?.key ?? ""));

/** What the drawer shows, a set or the sets that have no box, and how it opens and closes. */
function useDrawer() {
  const [at, setAt] = useState<{ readonly set: ToolSet | undefined }>();
  const add = useRef<HTMLButtonElement>(null);
  useLeave(() => {
    setAt(undefined);
  });
  const close = () => {
    // Nothing behind an open dialog can take the focus.
    flushSync(() => {
      setAt(undefined);
    });
    (document.getElementById(boxId(at?.set)) ?? add.current)?.focus();
  };
  const open = (set?: ToolSet) => {
    setAt({ set });
    void readTools();
  };
  return { at, setAt, add, open, close };
}

const boxList = (boxes: readonly SetBox[], onOpen: (set: ToolSet) => void) => (
  <ul className="flex flex-col gap-1.5">
    {boxes.map(box => (
      <li key={box.set.key}>
        <ToolSetBox
          {...{ box, id: boxId(box.set) }}
          popup="dialog"
          onClick={() => {
            onOpen(box.set);
          }}
        />
      </li>
    ))}
  </ul>
);

/** The last column of the overview: a box for each set that the task may call something of, and what adds to them. */
export function MayCall({ view }: { readonly view: TaskView }) {
  const reads = useMayCall(view);
  const { at, setAt, add, open, close } = useDrawer();
  const error = errorsOf(view.faults.found, "tools");
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5 self-center">
        {reads.boxes.length > 0 ? boxList(reads.boxes, open) : <Help>Nothing: it is granted no tools.</Help>}
        {error !== undefined && <FieldError>{error}</FieldError>}
      </div>
      <div className="col-start-5 row-start-3">
        <ConsoleButton
          ref={add}
          small
          look="draft"
          aria-haspopup="dialog"
          onClick={() => {
            open();
          }}
        >
          <Icon name="draft" />
          Add
        </ConsoleButton>
      </div>
      {at && (
        <ToolDrawer
          {...{ view, reads, set: at.set }}
          onChoose={set => {
            setAt({ set });
          }}
          onClose={close}
        />
      )}
    </>
  );
}
