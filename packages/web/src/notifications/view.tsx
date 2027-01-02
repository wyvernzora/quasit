import { useEffect, useRef } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import { useSay } from "../controls/toast.js";
import { standingText } from "../run/notices.js";

import { canMissRuns } from "./attention.js";
import { readingText, unreadText } from "./details.js";
import { AttentionPanel, ShowFilter } from "./panel.js";
import { markButton, useReads } from "./reads.js";
import { runRow } from "./rows.js";
import { details, endedRuns, notices, useProblems, useUnseenRuns } from "./use-attention.js";
import { emptyText, panelDrawn, type Show } from "./words.js";
import { automationStates } from "./automation-states.js";

/** Opening the screen reads at once what is else read each minute. */
function readNow() {
  for (const { refresh } of [endedRuns, automationStates, notices]) {
    refresh();
  }
}

/**
 * What needs attention: today's failed runs not marked as seen, then the problems, narrowed by the Show filter, which
 * the address holds. How a run failed is read from its calls for the rows drawn, where the list does not tell it.
 */
export function NotificationsView({ show }: { readonly show: Show }) {
  const say = useSay();
  const unseen = useUnseenRuns();
  const problems = useProblems();
  const ended = endedRuns.useSnapshot().value;
  const heading = useRef<HTMLHeadingElement>(null);
  const { value: read, error: unread } = details.useSnapshot();
  useEffect(readNow, []);
  const drawn = show === "problems" ? [] : unseen;
  const waiting = unread === undefined ? readingText : unreadText;
  const now = Date.now();
  const runs = drawn.map(run => runRow(run, standingText(run) ?? read?.get(run.runId) ?? waiting, now));
  const reads = useReads(show);
  const rows = [...runs, ...(show === "failed" ? [] : problems)];
  const ready = panelDrawn(
    reads.map(({ state }) => state),
    rows.length,
  );
  // Only the rows of a panel that is drawn are read, and none once the screen is left.
  useEffect(() => {
    details.want(ready ? drawn.filter(run => standingText(run) === undefined).map(({ runId }) => runId) : []);
    return () => {
      details.want([]);
    };
  });
  const canMiss = show !== "problems" && ended !== undefined && canMissRuns(ended);
  return (
    <Page label="Notifications">
      <PageHeader
        title="Notifications"
        titleRef={heading}
        actions={ready && unseen.length > 0 && markButton(unseen, say, heading)}
      />
      <div className="flex flex-wrap items-center gap-3.5">
        <ShowFilter show={show} />
      </div>
      {reads.map(({ told }) => told)}
      {ready && <AttentionPanel rows={rows} empty={emptyText[show]} canMiss={canMiss} />}
    </Page>
  );
}
