import { ConsoleButton } from "../../controls/button.js";
import { checkText } from "../check.js";
import { StateChip } from "../cells.js";
import { connectionState } from "../state.js";
import { boundBy, type ConnectionEntry } from "../entries.js";
import { Page, PageHeader } from "../../controls/page-header.js";
import { connectionHash } from "../../routes/hashes.js";
import { useSay } from "../../controls/toast.js";
import type { ConnectionReads } from "../use-reads.js";
import type { SettingsStore } from "../../settings/use-document.js";

import { ConnectionTools } from "./tools.js";
import { useConnectionDelete } from "./delete.js";
import { ConnectionDetails } from "./details.js";
import { ConnectionBroken } from "./broken.js";
import { affectedText } from "./affected.js";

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
      say(checkText({ time, name, state: now, secret }, all), "info");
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
