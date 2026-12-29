import type { Connection } from "@quasit/api";

import { ConsoleButton } from "../../controls/button.js";
import { StateChip } from "../cells.js";
import { connectionState, type ConnectionState } from "../state.js";
import { boundBy } from "../entries.js";
import { Page, PageHeader } from "../../controls/page-header.js";
import { connectionHash } from "../../routes/hashes.js";
import { useSay } from "../../controls/toast.js";
import type { ConnectionReads } from "../use-reads.js";
import type { SettingsStore } from "../../settings/use-document.js";

import { ConnectionTools } from "./tools.js";
import { useConnectionDelete } from "./delete.js";
import { ConnectionDetails } from "./details.js";
import { ConnectionBroken } from "./broken.js";
import { checkConnection } from "./recheck.js";
import { affectedText } from "./affected.js";

interface Props {
  readonly name: string;
  readonly entry: Connection;
  readonly settings: SettingsStore;
  readonly reads: ConnectionReads;
  /** Open the drawer to edit it, with the focus in the Secret field when `toSecret`. */
  readonly onEdit: (toSecret: boolean) => void;
}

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
    checkConnection({ reads, answer, name, secret, say });
  };
  return (
    <Page label={"Connection " + name}>
      <PageHeader
        crumbs={[{ label: "Connections", href: connectionHash() }, { label: name }]}
        title={name}
        chips={<StateChip state={state} />}
        actions={pageActions(onEdit, removal.ask)}
      />
      {removal.banner}
      {state.state === "broken" && brokenBanner({ name, state, secret, settings, reads, onEdit, onCheck: check })}
      <div className="grid grid-cols-[300px_minmax(0,1fr)] items-start gap-3.5">
        <ConnectionDetails entry={entry} secrets={secrets.data} bound={bound} />
        <ConnectionTools name={name} state={state} contracts={contracts.data} tasks={tasks.data?.tasks} />
      </div>
    </Page>
  );
}

/** The header's Edit and Delete buttons. */
function pageActions(onEdit: (toSecret: boolean) => void, onDelete: () => void) {
  return (
    <>
      <ConsoleButton
        onClick={() => {
          onEdit(false);
        }}
      >
        Edit
      </ConsoleButton>
      <ConsoleButton look="danger" onClick={onDelete}>
        Delete
      </ConsoleButton>
    </>
  );
}

/** What the broken banner shows and what its buttons do. */
interface BrokenContext {
  readonly name: string;
  readonly state: ConnectionState;
  readonly secret: string | undefined;
  readonly settings: SettingsStore;
  readonly reads: ConnectionReads;
  readonly onEdit: (toSecret: boolean) => void;
  readonly onCheck: () => void;
}

/** Why the connection does not work and what that affects, with Set secret and Check again. */
function brokenBanner({ name, state, secret, settings, reads, onEdit, onCheck }: BrokenContext) {
  const { tasks } = reads;
  return (
    <ConnectionBroken
      name={name}
      state={state}
      secret={secret}
      affects={tasks.data && affectedText(settings.state.answer?.settings.workflows ?? [], tasks.data.tasks, name)}
      busy={settings.state.busy !== undefined || reads.contracts.busy}
      onSetSecret={() => {
        onEdit(true);
      }}
      onCheck={onCheck}
    />
  );
}
