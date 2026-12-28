import { ConsoleButton } from "./console-button.js";
import { connectionRows } from "./connection-rows.js";
import { ConnectionsTable } from "./connections-table.js";
import { Icon } from "./icon.js";
import { Page, PageHeader } from "./page-header.js";
import { Note } from "./panel.js";
import { ReadFailure, SettingsFailure } from "./read-failure.js";
import { firstFailure } from "./use-read.js";
import type { ConnectionReads } from "./use-connection-reads.js";
import type { SettingsStore } from "./use-settings.js";

interface Props {
  readonly settings: SettingsStore;
  readonly reads: ConnectionReads;
  readonly onAdd: () => void;
}

/**
 * The connections of the settings document: each with its kind, its URL, its secret, whether it works, its tools and
 * what binds them, or a note that there are none; and a button that opens the drawer to add one.
 */
export function ConnectionList({ settings, reads, onAdd }: Props) {
  const { answer, error } = settings.state;
  const { secrets, contracts, tasks } = reads;
  const failed = firstFailure([
    ["The secrets", { ...secrets, reload: () => void secrets.load() }],
    ["The tools", { ...contracts, reload: () => void contracts.load() }],
    ["The tasks", { ...tasks, reload: () => void tasks.load() }],
  ]);
  const rows =
    answer && connectionRows(answer, { contracts: contracts.data, checking: contracts.busy, tasks: tasks.data?.tasks });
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
      {error && <SettingsFailure error={error} />}
      {failed && <ReadFailure {...failed} />}
      {rows === undefined ? (
        !error && <p className="text-muted-foreground">Reading the connections…</p>
      ) : rows.length === 0 ? (
        <Note title="No connections">Add one to give tasks tools from an external service.</Note>
      ) : (
        <ConnectionsTable rows={rows} secrets={secrets.data} />
      )}
    </Page>
  );
}
