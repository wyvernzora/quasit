import type { LiveSettings } from "@quasit/api/internal";

import { ConsoleButton } from "../../controls/button.js";
import { Page, PageHeader } from "../../controls/page-header.js";
import { ReadFailure } from "../../controls/read-failure.js";
import { useSay } from "../../controls/toast.js";
import { connectionHash } from "../../routes/hashes.js";
import { connectionAt, settings } from "../../saved/settings.js";
import { live } from "../../saved/members.js";
import { StateChip } from "../cells.js";
import type { LiveConnection } from "../entries.js";
import { boundBy } from "../rows.js";
import { connectionState, toldOf } from "../state.js";
import { askTools, tools } from "../tools.js";
import { checkedText } from "../words.js";

import { affectedText } from "./affected.js";
import { ConnectionBroken } from "./broken.js";
import { useConnectionDelete } from "./delete.js";
import { ConnectionDetails } from "./details.js";
import { ConnectionTools } from "./tools.js";

const clock = { hour: "2-digit", minute: "2-digit" } as const;

interface Props {
  readonly connection: LiveConnection;
  readonly now: LiveSettings;
  /** Open the drawer to edit it, with the focus in the Secret field when `toSecret`. */
  readonly onEdit: (toSecret: boolean) => void;
}

/** Ask the server again for what is live and then for the tools, and say whether the connection works now. */
async function check({ connectionId, name, auth }: LiveConnection, say: ReturnType<typeof useSay>) {
  await settings.refresh();
  await askTools();
  const { value: now, error } = settings.snapshot();
  if (error !== undefined) {
    say("Could not check " + name + ": the settings could not be read.", "info");
    return;
  }
  const connection = now && connectionAt(connectionId, now);
  if (connection) {
    const time = new Date().toLocaleTimeString("en-GB", clock);
    say(checkedText(time, name, connectionState(connection, now, tools.snapshot()), auth?.secret), "info");
  }
}

/**
 * One connection's page: whether it works, why not and what that affects, its details and the tools it lists, with
 * buttons that edit it and delete it.
 */
export function ConnectionPage({ connection, now, onEdit }: Props) {
  const say = useSay();
  const { connectionId, name, auth } = connection;
  const told = tools.useSnapshot();
  const tasks = live.useSnapshot().value?.tasks;
  const state = connectionState(connection, now, told);
  const { error: unread } = settings.useSnapshot();
  const removal = useConnectionDelete(connection);
  return (
    <Page label={"Connection " + name}>
      <PageHeader
        crumbs={[{ label: "Connections", href: connectionHash() }, { label: name }]}
        title={name}
        chips={<StateChip state={state} />}
        actions={pageActions(onEdit, removal.ask)}
      />
      {removal.banner}
      {unread !== undefined && (
        <ReadFailure what="The settings" error={unread} onRetry={() => void settings.refresh()} />
      )}
      {told.error !== undefined && <ReadFailure what="The tools" error={told.error} onRetry={() => void askTools()} />}
      {"code" in state && (
        <ConnectionBroken
          {...{ name, state, secret: auth?.secret, busy: told.isAsking }}
          affects={tasks && affectedText(now.automations, tasks, connectionId)}
          onSetSecret={() => {
            onEdit(true);
          }}
          onCheck={() => void check(connection, say)}
        />
      )}
      <div className="grid grid-cols-1 @3xl:grid-cols-[300px_minmax(0,1fr)] items-start gap-3.5">
        <ConnectionDetails {...{ connection, now }} bound={tasks && boundBy(tasks, connectionId)} />
        <ConnectionTools {...{ connection, state, tasks }} tools={toldOf(told, connectionId)?.tools ?? []} />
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
