import type { LiveConnection } from "../entries.js";

import { ConnectionFields } from "./fields.js";
import { EntryDrawer } from "./shared/frame.js";
import { useEntrySave } from "./shared/use-save.js";
import { ConnectionTold } from "./told.js";
import { connectionEntry } from "./use-save.js";

interface Props {
  /** The connection edited, as it was when the drawer was opened; none to add one. */
  readonly opened: LiveConnection | undefined;
  /** Whether the focus starts in the Secret field rather than the first. */
  readonly toSecret: boolean;
  readonly onClose: () => void;
}

/** The drawer that adds or edits a connection. */
export function ConnectionDrawer({ opened: first, toSecret, onClose }: Props) {
  const saving = useEntrySave(connectionEntry, first, onClose);
  const { form, setForm, end, opened, action, load } = saving;
  return (
    <EntryDrawer
      title={first ? "Edit " + first.name : "Add connection"}
      focus={toSecret ? "secret" : undefined}
      told={<ConnectionTold {...{ end, form, opened, action }} onLoad={load} />}
      {...{ saving, onClose }}
    >
      <ConnectionFields form={form} onForm={setForm} errors={end.errors} opened={opened} />
    </EntryDrawer>
  );
}
