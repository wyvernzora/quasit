import type { FieldWords } from "../../automations/change/conflict-note.js";
import type { SaveEnd } from "../../automations/change/save-end.js";
import { SaveTold } from "../../automations/change/save-told.js";
import { connectionKind, type LiveConnection } from "../entries.js";

import { type ConnectionForm, madeOf, type MadeConnection } from "./form.js";

/** The fields of a connection in words. Of its secret that is the name, as nobody tells the value. */
const fieldsOf = ({ name, driver, address, auth, tools }: MadeConnection): FieldWords => [
  ["Kind", connectionKind(driver)],
  ["Name", name],
  ["URL", address],
  ["Secret", auth?.secret ?? ""],
  ["Header", auth?.header ?? ""],
  ["Account", auth?.account ?? ""],
  ["Tools", typeof tools === "string" ? "All" : tools.join(", ")],
];

interface Props {
  readonly end: SaveEnd<LiveConnection>;
  readonly form: ConnectionForm;
  readonly opened: LiveConnection | undefined;
  /** The command that saves it. */
  readonly action: string;
  readonly onLoad: (stored: LiveConnection) => void;
}

/** What came of the last attempt to save that no field holds. */
export const ConnectionTold = ({ form, opened, ...told }: Props) => (
  <SaveTold {...told} name={form.name} typed={fieldsOf(madeOf(form, opened))} wordsOf={fieldsOf} />
);
