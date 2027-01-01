import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { Note } from "../controls/panel.js";
import { ReadFailure, SettingsFailure } from "../controls/read-failure.js";
import { firstFailure } from "../reads/use-read.js";
import { live } from "../saved/members.js";
import { settings } from "../saved/settings.js";

import { ConnectionsTable } from "./table.js";
import { connectionRows } from "./rows.js";
import { askTools, tools } from "./tools.js";

interface Props {
  readonly onAdd: () => void;
}

/**
 * The connections of the live settings: each with its kind, its URL, its secret, whether it works, its tools and
 * what binds them, or a note that there are none; and a button that opens the drawer to add one.
 */
export function ConnectionList({ onAdd }: Props) {
  const { value: now, error } = settings.useSnapshot();
  const told = tools.useSnapshot();
  const tasks = live.useSnapshot();
  const failed = firstFailure([
    ["The tools", { ...told, reload: () => void askTools() }],
    ["The tasks", { ...tasks, reload: () => void live.refresh() }],
  ]);
  const rows = now && connectionRows(now, told, tasks.value?.tasks);
  return (
    <Page label="Connections">
      <PageHeader
        title="Connections"
        actions={
          <ConsoleButton onClick={onAdd}>
            <Icon name="plus" />
            Add connection
          </ConsoleButton>
        }
      />
      {error !== undefined && <SettingsFailure error={error} />}
      {now && failed && <ReadFailure {...failed} />}
      {now === undefined || rows === undefined ? (
        error === undefined && <p className="text-muted-foreground">Reading the connections…</p>
      ) : rows.length === 0 ? (
        <Note title="No connections">Add one to give tasks tools from an external service.</Note>
      ) : (
        <ConnectionsTable rows={rows} now={now} />
      )}
    </Page>
  );
}
