import { useMemo, useState } from "react";

import type { ToldRun } from "@quasit/api/internal";

import { cn } from "../../../components/ui/utils.js";
import { control } from "../../../controls/form.js";
import { Help } from "../../../controls/panel.js";
import { Reading } from "../../../controls/read-failure.js";
import { gapTexts } from "../../../run/notices.js";
import { isUnread, unprovenText } from "../../../run/selection.js";
import { isOngoing } from "../../../runs/status.js";
import { pathCeiling } from "../call-paths.js";
import type { WatchFailure } from "../run-watch.js";
import type { TestResult } from "../store.js";

import { compareTests } from "./rows.js";
import { CompareTable } from "./table.js";

interface Props {
  /** The tests of the task, newest first. */
  readonly tests: readonly TestResult[];
  readonly answers: ReadonlyMap<string, ToldRun>;
  readonly failures: ReadonlyMap<string, WatchFailure>;
}

interface Told {
  readonly n: number;
  readonly told: ToldRun;
}

/** Two tests side by side, once two have started: how they differ, or why one cannot be compared. */
export function TestCompare({ tests, answers, failures }: Props) {
  const [pair, setPair] = usePair(tests);
  const chosen = pair.flatMap(runId => tests.find(test => test.runId === runId) ?? []);
  const told = chosen.flatMap(({ n, runId }) => {
    const answer = failures.get(runId)?.isGone ? undefined : answers.get(runId);
    return answer ? [{ n, told: answer }] : [];
  });
  const obstacles = [...new Set(told.flatMap(each => obstacleOf(each) ?? []))];
  const unread = [...new Set(chosen)].filter(({ n }) => !told.some(each => each.n === n));
  const [one, other] = told;
  if (tests.length < 2) {
    return null;
  }
  return (
    <section aria-label="Compare" className="flex flex-col gap-2 rounded-md border border-border bg-card px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="text-[13px] font-bold text-ink-2">Compare</h3>
        {testSelect("First test", tests, pair[0], runId => {
          setPair([runId, pair[1]]);
        })}
        <span>with</span>
        {testSelect("Second test", tests, pair[1], runId => {
          setPair([pair[0], runId]);
        })}
      </div>
      {unread.map(({ n, runId }) => {
        const { error, retry = () => undefined } = failures.get(runId) ?? {};
        return <Reading key={runId} what={"The run of test " + String(n)} error={error} onRetry={retry} />;
      })}
      {obstacles.map(text => (
        <Help key={text}>{text}</Help>
      ))}
      {one && other && obstacles.length === 0 && <Comparison one={one} other={other} />}
    </section>
  );
}

/** The runs of the two tests chosen: the newest two at first, and again once there is a newer one. */
function usePair([newest, before = newest]: readonly TestResult[]) {
  const latest = [before?.runId, newest?.runId] as const;
  const [state, setState] = useState({ newest: newest?.runId, pair: latest });
  if (state.newest !== newest?.runId) {
    setState({ newest: newest?.runId, pair: latest });
  }
  const setPair = (pair: typeof latest) => {
    setState({ newest: newest?.runId, pair });
  };
  return [state.pair, setPair] as const;
}

/** Why a test is not compared, if its run does not tell for sure what it did. */
function obstacleOf({ n, told: { run, selection, incomplete } }: Told) {
  const test = "test " + String(n);
  if (isOngoing(run.status)) {
    return "Test " + String(n) + " has not ended, so it is not compared yet.";
  }
  if (selection.state === "unproven") {
    return unprovenText(selection) + ", so " + test + " is not compared" + (isUnread(selection) ? " yet." : ".");
  }
  return incomplete.includes("contradiction")
    ? "What was kept of " + test + " does not agree with itself, so it is not compared."
    : undefined;
}

function Comparison({ one, other }: { readonly one: Told; readonly other: Told }) {
  const { rows, isCut, summary } = useMemo(() => compareTests(one.told, other.told), [one.told, other.told]);
  const gaps = [one, other].flatMap(({ n, told }) => gapTexts(told).map(text => "Test " + String(n) + ": " + text));
  return (
    <>
      <strong className="[overflow-wrap:anywhere]">{summary}</strong>
      <CompareTable rows={rows} one={one.n} other={other.n} />
      {isCut && <Help>Only the first {String(pathCeiling)} rows are listed.</Help>}
      {[...new Set(gaps)].map(text => (
        <Help key={text}>{text}</Help>
      ))}
    </>
  );
}

function testSelect(
  label: string,
  tests: readonly TestResult[],
  runId: string | undefined,
  choose: (runId: string) => void,
) {
  return (
    <select
      aria-label={label}
      className={cn(control, "min-h-7")}
      value={runId}
      onChange={event => {
        choose(event.target.value);
      }}
    >
      {tests.toReversed().map(test => (
        <option key={test.runId} value={test.runId}>
          Test {String(test.n)}
        </option>
      ))}
    </select>
  );
}
