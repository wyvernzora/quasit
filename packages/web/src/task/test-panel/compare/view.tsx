import { useMemo } from "react";

import type { RunAnswer } from "../../../api/client.js";
import { pathCeiling } from "../call-paths.js";
import { cn } from "../../../components/ui/utils.js";
import { control } from "../../../controls/form.js";
import { Help } from "../../../controls/panel.js";
import { Reading } from "../../../controls/read-failure.js";
import type { WatchFailure } from "../run-watch.js";

import { CompareTable } from "./table.js";
import { compareTests } from "./rows.js";

/** A test, and the targets that were pinned when it started. */
interface TestResult {
  readonly n: number;
  readonly runId: string;
  readonly pinned: ReadonlySet<string>;
}

type Pair = (number | undefined)[];

interface Props {
  /** The tests of the task, newest first, two or more. */
  readonly tests: readonly TestResult[];
  readonly answers: ReadonlyMap<string, RunAnswer>;
  readonly failures: ReadonlyMap<string, WatchFailure>;
  /** The numbers of the tests compared. */
  readonly pair: Pair;
  readonly setPair: (pair: Pair) => void;
}

/**
 * Two tests side by side, as the design compares them: the summary, then each input value and call that differs or not. A test still running or whose run could not be read
 * cannot be compared, and the block says so in the table's place. The comparison is worked out once per pair of runs.
 */
export function TestCompare({ tests, answers, failures, pair, setPair }: Props) {
  const [first, second] = pair.map(n => tests.find(test => test.n === n) ?? tests[0]);
  const [firstAnswer, secondAnswer] = [first, second].map(test => (test ? answers.get(test.runId) : undefined));
  const ready =
    firstAnswer && secondAnswer && firstAnswer.run.status !== "running" && secondAnswer.run.status !== "running";
  const shown = useMemo(
    () =>
      ready && first && second
        ? compareTests({ answer: firstAnswer, pinned: first.pinned }, { answer: secondAnswer, pinned: second.pinned })
        : undefined,
    [ready, firstAnswer, secondAnswer, first, second],
  );
  const failure = [first, second].map(test => test && failures.get(test.runId)).find(each => each !== undefined);
  const choose = (side: number, label: string) => testSelect({ side, label, tests, pair, setPair });
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-card px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="text-[13px] font-bold text-ink-2">Compare</h3>
        {choose(0, "First test")}
        <span>with</span>
        {choose(1, "Second test")}
      </div>
      {!shown ? (
        <Reading what="The run" error={failure?.error} onRetry={failure?.retry ?? (() => undefined)} />
      ) : (
        comparison(shown, first?.n, second?.n)
      )}
    </div>
  );
}

function comparison(shown: ReturnType<typeof compareTests>, first: number | undefined, second: number | undefined) {
  return (
    <>
      <strong>{shown.summary}</strong>
      <CompareTable rows={shown.rows} a={first} b={second} />
      {shown.cut && <Help>Only the first {String(pathCeiling)} rows are listed.</Help>}
    </>
  );
}

interface TestSelect {
  readonly side: number;
  readonly label: string;
  readonly tests: readonly TestResult[];
  readonly pair: Pair;
  readonly setPair: (pair: Pair) => void;
}

function testSelect({ side, label, tests, pair, setPair }: TestSelect) {
  return (
    <select
      aria-label={label}
      className={cn(control, "min-h-7")}
      value={String(pair[side])}
      onChange={event => {
        setPair(pair.map((n, index) => (index === side ? Number(event.target.value) : n)));
      }}
    >
      {[...tests].reverse().map(test => (
        <option key={test.runId} value={String(test.n)}>
          Test {String(test.n)}
        </option>
      ))}
    </select>
  );
}
