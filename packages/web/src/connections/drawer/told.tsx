import { FieldError } from "../../controls/form.js";
import { ConflictNote, type VersionRow } from "../../workflows/change/conflict-note.js";
import { NotKnown } from "../../workflows/change/not-known.js";
import { connectionKind, type LiveConnection } from "../entries.js";

import { type ConnectionForm, madeOf, type MadeConnection } from "./form.js";
import type { SaveEnd } from "./save.js";

/** The fields of a connection in words. Of its secret that is the name, as nobody tells the value. */
const fieldsOf = ({ name, driver, address, auth, tools }: MadeConnection): (readonly [string, string])[] => [
  ["Kind", connectionKind(driver)],
  ["Name", name],
  ["URL", address],
  ["Secret", auth?.secret ?? ""],
  ["Header", auth?.header ?? ""],
  ["Account", auth?.account ?? ""],
  ["Tools", typeof tools === "string" ? "All" : tools.join(", ")],
];

/** The connection as the form makes it beside what the server has. */
function versionsOf(made: MadeConnection, stored: LiveConnection): VersionRow[] {
  const there = fieldsOf(stored);
  return fieldsOf(made).map(([label, typed], index) => [label, typed, there[index]?.[1] ?? ""]);
}

interface Props {
  readonly end: SaveEnd;
  readonly form: ConnectionForm;
  readonly opened: LiveConnection | undefined;
  /** The command that saves it. */
  readonly action: string;
  readonly onLoad: (stored: LiveConnection) => void;
}

/** What came of the last attempt to save that no field holds. */
export function SaveTold({ end, form, opened, action, onLoad }: Props) {
  const { refused, conflict } = end;
  return (
    <>
      <NotKnown action={action} what={form.name + " was saved"} />
      {refused !== undefined && <FieldError>{refused}</FieldError>}
      {conflict && (
        <ConflictNote
          name={form.name}
          rows={conflict.stored && versionsOf(madeOf(form, opened), conflict.stored)}
          onLoad={() => {
            if (conflict.stored) {
              onLoad(conflict.stored);
            }
          }}
        />
      )}
    </>
  );
}
