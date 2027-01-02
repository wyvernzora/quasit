import { Panel, PanelTitle } from "../../controls/panel.js";
import { TextLink } from "../../controls/text-link.js";
import { tabHash } from "../../routes/hashes.js";
import type { ChangedRow } from "../changed-tasks.js";

const listed = new Intl.ListFormat("en-GB");

const draftNote =
  "Your draft is not changed. Where it differs from this version, the draft goes live with the next publication, " +
  "unless you drop those changes.";

/** Which tasks go back beside the one that somebody came from, if that is one of them. */
function othersText(rows: readonly ChangedRow[], taskId: string | undefined) {
  const others = rows.filter(row => row.taskId !== taskId).map(({ name }) => name);
  const also = others.length < rows.length ? "also " : "";
  return others.length > 0 && `This ${also}takes back ${listed.format(others)}. `;
}

interface Props {
  readonly rows: readonly ChangedRow[];
  readonly taskId: string | undefined;
}

/** What going back does and leaves, and how to change only the task that somebody came from. */
export function BeforeGoingBack({ rows, taskId }: Props) {
  const task = rows.find(row => row.taskId === taskId);
  return (
    <div className="flex max-w-[90ch] flex-col gap-1.5 [overflow-wrap:anywhere]">
      <p>
        {othersText(rows, taskId)}It changes what runs now. Settings and automations stay. {draftNote}
      </p>
      {task && !task.isRemoved && (
        <p>
          To change only {task.name},{" "}
          <TextLink href={tabHash(task.taskId, "history")}>take its version into the draft</TextLink> instead.
        </p>
      )}
    </div>
  );
}

export const WentBack = ({ earlier }: { readonly earlier: string }) => (
  <Panel role="region" aria-label="Went back">
    <PanelTitle>Went back to {earlier}</PanelTitle>
    <span>It was made live again, as a new version.</span>
    <span>{draftNote}</span>
    <TextLink href="#draft" className="self-start">
      See the draft
    </TextLink>
  </Panel>
);

export const liveAlready = (
  <Panel>
    <PanelTitle>This is live already</PanelTitle>
    <span>Nothing would change.</span>
  </Panel>
);
