import { useLayoutEffect, useRef, useState } from "react";

import { Drawer } from "../../controls/drawer.js";
import { control } from "../../controls/form.js";
import { Help } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";
import { TextLink } from "../../controls/text-link.js";
import { SaveState } from "../../draft/save-state.js";
import { connectionHash } from "../../routes/hashes.js";
import { withGrants, withoutGrants } from "../grant-tool/grant.js";
import type { ToolSet } from "../grant-tool/sets.js";
import type { TaskView } from "../view.js";

import { ToolGroup } from "./group.js";
import type { MayCallReads } from "./reads.js";
import { faultMarks, rowGroups, type ToolRow } from "./rows.js";
import { ToolSetBox } from "./set-box.js";

interface Props {
  readonly view: TaskView;
  readonly reads: MayCallReads;
  /** The set whose tools are chosen, or none to choose one that has no box. */
  readonly set: ToolSet | undefined;
  readonly onChoose: (set: ToolSet) => void;
  readonly onClose: () => void;
}

/** The drawer that grants what is in one set and configures the grants, each change going into the draft at once. */
export function ToolDrawer({ view, reads, set, onChoose, onClose }: Props) {
  return (
    <Drawer title={set?.name ?? "Add"} onClose={onClose}>
      {set ? (
        <SetTools key={set.key} {...{ view, reads, set }} />
      ) : (
        <div className="flex flex-col gap-1.5 overflow-auto px-4 py-3.5">
          {reads.others.map(box => (
            <ToolSetBox
              key={box.set.key}
              box={box}
              onClick={() => {
                onChoose(box.set);
              }}
            />
          ))}
          {unreadNotes(reads)}
          {reads.unread.length + reads.others.length === 0 && <Help>Each set has a box already.</Help>}
        </div>
      )}
    </Drawer>
  );
}

const unreadNotes = ({ unread }: MayCallReads) => unread.map(each => <Reading key={each.what} {...each} />);

/** What grants rows or takes their grants away, in the draft. */
const ticker =
  ({ session, values }: TaskView) =>
  (rows: readonly ToolRow[], isGranted: boolean) => {
    const tools = isGranted
      ? withGrants(values.tools, rows, session.task.taskId)
      : withoutGrants(
          values.tools,
          rows.map(({ tool }) => tool?.alias),
        );
    session.edit({ tools });
    void session.save();
  };

/**
 * The marks of the rows that stand first: those with a fault, as long as nothing was edited since the drawer opened.
 * After that no row leaves its place under somebody who types or ticks.
 */
function useFirst({ session }: TaskView, rows: readonly ToolRow[]) {
  const { generation } = session.useSnapshot().edits.mine;
  const [opened] = useState(generation);
  const marks = faultMarks(rows);
  const [first, setFirst] = useState(marks);
  if (generation === opened && marks.join() !== first.join()) {
    setFirst(marks);
  }
  return first;
}

/** Takes the focus when what had it is gone, as the row of a grant of something that does not exist. */
function useFocusKept() {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (document.activeElement === document.body) {
      body.current?.focus();
    }
  });
  return body;
}

/** Whether no read is under way, which would move a row to another group under somebody who types in it. */
const isSettled = ({ kind, key }: ToolSet, { unread, asked }: MayCallReads) =>
  kind === "task" || (unread.every(({ error }) => error !== undefined) && asked.every(each => each.key !== key));

type SetProps = Pick<Props, "view" | "reads"> & { readonly set: ToolSet };

function SetTools({ view, reads, set }: SetProps) {
  const [query, setQuery] = useState("");
  const rows = reads.rows.filter(row => row.set.key === set.key);
  const groups = rowGroups(rows, useFirst(view, rows), query);
  const isRead = isSettled(set, reads);
  const onTick = ticker(view);
  return (
    <div ref={useFocusKept()} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
      <div className="flex flex-col gap-2 border-b border-hairline px-4 py-3">
        <div className="max-h-[40vh] overflow-auto empty:hidden">
          <SaveState session={view.session} />
        </div>
        {connectionNote(
          set,
          reads,
          rows.some(({ writes }) => writes !== undefined),
        )}
        <input
          type="search"
          aria-label="Filter by name"
          placeholder="Filter by name"
          className={control}
          value={query}
          onChange={event => {
            setQuery(event.target.value);
          }}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 py-3.5">
        <Help>A tick goes into the draft at once and applies when you publish.</Help>
        {isRead && groups.map(group => <ToolGroup key={group.title} {...{ ...group, view, onTick }} />)}
        {set.kind !== "task" && unreadNotes(reads)}
        {isRead && groups.length === 0 && (
          <Help>{query.trim() ? "Nothing matches “" + query.trim() + "”." : "Nothing here."}</Help>
        )}
      </div>
    </div>
  );
}

/** That a connection is broken, or did not tell its tools. */
function connectionNote(
  { key, connectionId = "" }: ToolSet,
  { unbuilt, silent, asked }: MayCallReads,
  hasTools: boolean,
) {
  if (asked.some(each => each.key === key)) {
    return <Help>Asking for its tools…</Help>;
  }
  if (unbuilt.includes(connectionId)) {
    return (
      <p className="text-warn">
        This connection is broken. <TextLink href={connectionHash(connectionId)}>See why</TextLink>
      </p>
    );
  }
  return (
    silent.some(each => each.key === key) && (
      <Help>Not answering{hasTools && ", so these are the tools it had before"}</Help>
    )
  );
}
