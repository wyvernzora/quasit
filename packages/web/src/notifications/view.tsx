import { useEffect } from "react";

import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { ReadFailure, Reading, SettingsFailure } from "../controls/read-failure.js";
import type { WorkflowsState } from "../settings/workflows-state.js";
import { useSay } from "../controls/toast.js";

import { AttentionPanel, ShowFilter } from "./panel.js";
import { emptyText, panelDrawn, readState, type Show, shownRows } from "./words.js";
import { unseen } from "./store.js";
import { problemRow, runRow } from "./rows.js";
import { capped, seenToast } from "./attention.js";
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
  const { answer } = settings;
  const problems =
    show === "failed"
      ? []
      : (answer?.problems ?? []).map((problem, index) => problemRow(problem, index, answer?.settings.workflows ?? []));
  const reads = [
    ...(show === "problems" ? [] : [readState(failed.runs, failed.error)]),
    ...(show === "failed" ? [] : [readState(answer, settings.error)]),
  ];
  const rows = shownRows(show, runs, problems);
  const ready = panelDrawn(reads, rows.length);
  // Only the rows of a panel that is drawn are read, and none once the screen is left.
  useEffect(() => {
    details.want(ready ? drawn.map(run => run.runId) : []);
    return () => {
      details.want([]);
    };
  });
  const mark = ready && listed.length > 0 && (
    <ConsoleButton
      look="now"
      onClick={() => {
        say(seenToast(attention.markSeen()));
      }}
    >
      <Icon name="now" />
      Mark failed runs as seen
    </ConsoleButton>
  );
  return (
    <Page label="Notifications">
      <PageHeader title="Notifications" actions={mark} />
      <div className="flex flex-wrap items-center gap-3.5">
        <ShowFilter show={show} />
      </div>
      {show !== "problems" &&
        (failed.runs === undefined ? (
          <Reading what="The failed runs" error={failed.error} onRetry={attention.read} />
        ) : (
          failed.error !== undefined && (
            <ReadFailure what="The failed runs" error={failed.error} onRetry={attention.read} />
          )
        ))}
      {show !== "failed" &&
        (answer === undefined && settings.error === undefined ? (
          <p className="text-muted-foreground">Reading the settings…</p>
        ) : (
          settings.error !== undefined && <SettingsFailure error={settings.error} />
        ))}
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
