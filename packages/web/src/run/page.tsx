import { useState } from "react";

import type { ToldRun } from "@quasit/api/internal";

import { Page, PageHeader } from "../controls/page-header.js";
import { usePoll } from "../reads/hooks.js";
import { runHash } from "../routes/hashes.js";
import { isOngoing } from "../runs/status.js";
import { shortRun } from "../runs/words.js";
import { findCall } from "../trace/failure.js";
import { callsOf } from "../trace/saved-calls.js";

import { runAgain } from "./again.js";
import { CallPanel } from "./call-panel.js";
import { CallsPanel } from "./calls-panel.js";
import { RunPageHeader } from "./header.js";
import { gapTexts, Standing } from "./notices.js";
import { readRun } from "./read.js";
import { isUnread } from "./selection.js";

interface Props {
  readonly runId: string;
  /** The call the address selects by its path, or none for the run's root. */
  readonly invocationId: string | undefined;
}

/** Interval of a running run's refresh, as a run's page has always refreshed. */
export const runRefreshMs = 2000;

const canChange = (told: ToldRun | "gone") =>
  told !== "gone" && (isOngoing(told.run.status) || isUnread(told.selection));

/**
 * One run's page, read again every two seconds while the run is there and not over. The selection is part of the
 * address, so it holds. Reading starts nothing.
 */
export function RunPage({ runId, invocationId }: Props) {
  const [isFollowed, setFollowed] = useState(true);
  const { data: told, error } = usePoll(() => readRun(runId), runRefreshMs, isFollowed, runId);
  if (told && canChange(told) !== isFollowed) {
    setFollowed(!isFollowed);
  }
  return <ReadRunPage {...{ runId, invocationId, told, error }} />;
}

interface ReadProps extends Props {
  /** The run as it was read, if it was. */
  readonly told: ToldRun | "gone" | undefined;
  /** Why the run could not be read, or not again. */
  readonly error: string | undefined;
}

/** The page as far as the run was read. */
export function ReadRunPage({ runId, told, ...given }: ReadProps) {
  if (told === "gone") {
    return <UntoldRunPage runId={runId} error="There is no run with this ID, or not any more." />;
  }
  return told ? <ToldRunPage told={told} {...given} /> : <UntoldRunPage runId={runId} error={given.error} />;
}

/** The page of a run of which nothing is known, or not yet. */
function UntoldRunPage({ runId, error }: Pick<ReadProps, "runId" | "error">) {
  return (
    <Page label={"Run " + shortRun(runId)}>
      <PageHeader
        crumbs={[{ label: "Runs", href: "#runs" }, { label: shortRun(runId) }]}
        title={"Run " + shortRun(runId)}
      />
      <p className={error ? "text-bad" : "text-muted-foreground"}>{error ?? "Reading the run…"}</p>
    </Page>
  );
}

interface ShownProps extends Pick<ReadProps, "invocationId" | "error"> {
  readonly told: ToldRun;
}

/** A run as it was read: its header, how it stands, the tree of its calls and the selected call. */
function ToldRunPage({ told, invocationId, error }: ShownProps) {
  const { run, selection } = told;
  const calls = callsOf(told.tree);
  const root = calls[0];
  const call = (invocationId === undefined ? undefined : findCall(calls, invocationId)) ?? root;
  return (
    <Page label={"Run " + shortRun(run.runId)}>
      <RunPageHeader told={told} calls={calls} />
      {error && <p className="text-bad">{error}</p>}
      <Standing told={told} />
      <div className="grid grid-cols-[minmax(400px,1fr)_minmax(0,1.2fr)] items-start gap-3.5">
        <CallsPanel
          calls={calls}
          selected={call?.id}
          gaps={gapTexts(told)}
          note={runAgain(told, calls).note}
          onSelect={id => {
            location.hash = runHash(run.runId, id);
          }}
        />
        {call && root && <CallPanel runId={run.runId} {...{ selection, call, root }} />}
      </div>
    </Page>
  );
}
