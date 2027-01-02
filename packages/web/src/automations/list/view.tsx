import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { Page, PageHeader } from "../../controls/page-header.js";
import { Note, PanelTitle } from "../../controls/panel.js";
import { ReadFailure, SettingsFailure } from "../../controls/read-failure.js";
import { newAutomationHash } from "../../routes/hashes.js";
import { live } from "../../saved/members.js";
import { useSets } from "../../saved/sets.js";
import { settings } from "../../saved/settings.js";
import { byName, setAt, setRows, setTitle } from "../../tasks/sets.js";
import { SetsPanel } from "../../tasks/sets-panel.js";
import type { LiveAutomation } from "../live/entries.js";
import { HeldNote } from "../live/held-note.js";
import { useNewestRuns } from "../live/newest.js";
import { StandingUnread } from "../live/standing.js";
import { useSwitch } from "../live/switch.js";

import { type TableProps, AutomationsTable } from "./table.js";

const newButton = (look: "plain" | "now") => (
  <ConsoleButton
    look={look}
    onClick={() => {
      location.hash = newAutomationHash();
    }}
  >
    <Icon name="plus" />
    New automation
  </ConsoleButton>
);

const emptyNote = (
  <Note title="No automations yet" action={newButton("now")}>
    An automation starts a task on a schedule, or each time a polling task returns items. Saving one applies at once.
  </Note>
);

const tasksFailure = (error: string | undefined) =>
  error !== undefined && <ReadFailure what="The tasks" error={error} onRetry={() => void live.refresh()} />;

interface ListedProps extends Omit<TableProps, "automations"> {
  readonly all: readonly LiveAutomation[];
  readonly set: string | undefined;
}

/** The automations beside their sets, those of one set alone where the list is narrowed to it. */
function Listed({ all, set, ...table }: ListedProps) {
  const sets = useSets();
  const automations = all.filter(({ setId }) => set === undefined || (setId ?? "") === set);
  const rows = setRows(
    all.map(({ setId }) => setId),
    sets,
  );
  return (
    <div className="grid grid-cols-1 @2xl:grid-cols-[190px_minmax(0,1fr)] @4xl:grid-cols-[240px_minmax(0,1fr)] items-start gap-3.5">
      <SetsPanel view="automations" sets={rows.filter(({ count }) => count > 0)} total={all.length} current={set} />
      <div className="flex min-w-0 flex-col gap-2">
        {set !== undefined && <PanelTitle>{setTitle(setAt(set, sets))}</PanelTitle>}
        {automations.length === 0 ? (
          <Note title="No automations in this set" />
        ) : (
          <AutomationsTable automations={automations} {...table} />
        )}
      </div>
    </div>
  );
}

interface Props {
  readonly active: boolean;
  /** The address of the set that the list is narrowed to, none for all automations. */
  readonly set: string | undefined;
}

/**
 * The automations of the live settings by their names, beside their sets: each with its switch, its trigger and its newest run, read again
 * while the list is `active`, and a button that runs it once now.
 */
export function AutomationList({ active, set }: Props) {
  const { value: now, error } = settings.useSnapshot();
  const tasks = live.useSnapshot();
  const automations = now?.automations.toSorted((a, b) => byName(a.name, b.name));
  const newest = useNewestRuns(now?.automations.map(({ automationId }) => automationId) ?? [], active);
  const { question, toggle, askedId } = useSwitch();
  return (
    <Page label="Automations">
      <PageHeader title="Automations" actions={newButton("plain")} />
      <HeldNote />
      {error !== undefined && <SettingsFailure error={error} />}
      {now && tasksFailure(tasks.error)}
      <StandingUnread what="The state of the automations" />
      {question}
      {automations === undefined ? (
        error === undefined && <p className="text-muted-foreground">Reading the automations…</p>
      ) : automations.length === 0 ? (
        emptyNote
      ) : (
        <Listed all={automations} tasks={tasks.value?.tasks} onSwitch={toggle} {...{ set, newest, askedId }} />
      )}
    </Page>
  );
}
