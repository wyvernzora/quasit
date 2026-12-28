import { affectedText } from "./affected.js";
import { ConsoleButton } from "./console-button.js";
import { ConnectionBroken } from "./connection-broken.js";
import { checkText } from "./connection-check.js";
import { StateChip } from "./connection-cells.js";
import { ConnectionDetails } from "./connection-details.js";
import { useConnectionDelete } from "./connection-delete.js";
import { connectionState } from "./connection-state.js";
import { ConnectionTools } from "./connection-tools.js";
import { boundBy, type ConnectionEntry } from "./connections.js";
import { Page, PageHeader } from "./page-header.js";
import { connectionHash } from "./route.js";
import { useSay } from "./toast.js";
import type { ConnectionReads } from "./use-connection-reads.js";
import type { SettingsStore } from "./use-settings.js";

interface Props {
  readonly name: string;
  readonly entry: ConnectionEntry;
  readonly settings: SettingsStore;
  readonly reads: ConnectionReads;
  /** Open the drawer to edit it, with the focus in the Secret field when `toSecret`. */
  readonly onEdit: (toSecret: boolean) => void;
}

const clock = { hour: "2-digit", minute: "2-digit" } as const;

/**
 * One connection's page: whether it works, why not and what that affects, its details and the tools it lists, with
 * buttons that edit it and delete it.
 */
export function ConnectionPage({ name, entry, settings, reads, onEdit }: Props) {
  const say = useSay();
  const { answer } = settings.state;
  const { contracts, secrets, tasks } = reads;
  const state = connectionState(name, answer?.problems ?? [], contracts.data, contracts.busy);
  const secret = entry.auth?.secret;
  const bound = tasks.data && boundBy(tasks.data.tasks, name);
  const removal = useConnectionDelete(name, settings, reads);
  const check = () => {
    void reads.refresh().then(all => {
      const { settings: read, contracts: listing } = all;
      const problems = read && "answer" in read ? read.answer.problems : (answer?.problems ?? []);
      const now = connectionState(name, problems, "data" in listing ? listing.data : undefined, false);
      const time = new Date().toLocaleTimeString("en-GB", clock);
      say(checkText(time, name, now, secret, all), "info");
    });
  };
  return (
    <Page label={"Connection " + name}>
      <PageHeader
        crumbs={[{ label: "Connections", href: connectionHash() }, { label: name }]}
        title={name}
        chips={<StateChip state={state} />}
        actions={
          <>
            <ConsoleButton
              onClick={() => {
                onEdit(false);
              }}
            >
              Edit
            </ConsoleButton>
            <ConsoleButton look="danger" onClick={removal.ask}>
              Delete
            </ConsoleButton>
          </>
        }
      />
      {removal.banner}
      {state.state === "broken" && (
        <ConnectionBroken
          name={name}
          state={state}
          secret={secret}
          affects={tasks.data && affectedText(answer?.settings.workflows ?? [], tasks.data.tasks, name)}
          busy={settings.state.busy !== undefined || contracts.busy}
          onSetSecret={() => {
            onEdit(true);
          }}
          onCheck={check}
        />
      )}
      <div className="grid grid-cols-[300px_minmax(0,1fr)] items-start gap-3.5">
        <ConnectionDetails entry={entry} secrets={secrets.data} bound={bound} />
        <ConnectionTools name={name} state={state} contracts={contracts.data} tasks={tasks.data?.tasks} />
      </div>
    </Page>
  );
}
