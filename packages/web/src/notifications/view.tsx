import { useEffect } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import type { WorkflowsState } from "../settings/workflows-state.js";
import { useSay } from "../controls/toast.js";

import { AttentionPanel, ShowFilter } from "./panel.js";
import { emptyText, panelDrawn, readState, type Show, shownRows } from "./words.js";
import { type Attention, unseen } from "./store.js";
import { problemRow, runRow } from "./rows.js";
import { capped } from "./attention.js";
import { failedRunsRead, markButton, settingsRead } from "./reads.js";
import { attention, useAttention, useDetails } from "./use-attention.js";

interface Props {
  readonly show: Show;
  /** The settings answer the header holds, whose problems the screen lists. */
  readonly settings: WorkflowsState;
}

/**
 * What needs attention: today's failed runs not marked as seen, then the server's problems, narrowed by the Show filter,
 * which the address holds. A failed run's detail is read from its trace for the rows drawn.
 */
export function NotificationsView({ show, settings }: Props) {
  const say = useSay();
  const failed = useAttention();
  const details = useDetails();
  // Opening the screen reads the failed runs at once.
  useEffect(attention.read, []);
  const listed = unseen(failed);
  const drawn = show === "problems" ? [] : listed;
  const now = Date.now();
  const runs = drawn.map(run => runRow(run, details.detail(run.runId), now));
  const problems = problemRows(show, settings);
  const reads = shownReads(show, failed, settings);
  const rows = shownRows(show, runs, problems);
  const ready = panelDrawn(reads, rows.length);
  // Only the rows of a panel that is drawn are read, and none once the screen is left.
  useEffect(() => {
    details.want(ready ? drawn.map(run => run.runId) : []);
    return () => {
      details.want([]);
    };
  });
  const mark = ready && listed.length > 0 && markButton(say);
  return (
    <Page label="Notifications">
      <PageHeader title="Notifications" actions={mark} />
      <div className="flex flex-wrap items-center gap-3.5">
        <ShowFilter show={show} />
      </div>
      {show !== "problems" && failedRunsRead(failed)}
      {show !== "failed" && settingsRead(settings)}
      {ready && (
        <AttentionPanel
          rows={rows}
          empty={emptyText[show]}
          capped={show !== "problems" && capped(failed.runs ?? [], listed)}
        />
      )}
    </Page>
  );
}

/** The server's problems as rows, unless the filter shows the failed runs alone. */
function problemRows(show: Show, { answer }: WorkflowsState) {
  return show === "failed"
    ? []
    : (answer?.problems ?? []).map((problem, index) => problemRow(problem, index, answer?.settings.workflows ?? []));
}

/** How the reads the filter lists from stand: the failed runs', then the settings'. */
function shownReads(show: Show, failed: Attention, { answer, error }: WorkflowsState) {
  return [
    ...(show === "problems" ? [] : [readState(failed.runs, failed.error)]),
    ...(show === "failed" ? [] : [readState(answer, error)]),
  ];
}
