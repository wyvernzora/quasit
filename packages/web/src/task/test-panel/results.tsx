import { type Dispatch, type SetStateAction, useState } from "react";

import type { RunAnswer } from "../../api/client.js";
import { ReadFailure } from "../../controls/read-failure.js";
import { useSay } from "../../controls/toast.js";
import type { TaskEntry } from "../../tasks/entries.js";

import { RunWatch, type WatchFailure } from "./run-watch.js";
import { TestCompare } from "./compare/view.js";
import { SaveTests } from "./save/view.js";
import { endText } from "./outcome.js";
import { resultButtons } from "./result-buttons.js";
import { TestResultView } from "./result-view.js";
import type { TestResult } from "./store.js";

/** What is held for each test's run, of the tests listed only, so that a test no longer listed lets go of its run. */
const listed = <T,>(held: ReadonlyMap<string, T>, tests: readonly TestResult[]) =>
  new Map([...held].filter(([runId]) => tests.some(test => test.runId === runId)));

/** The tests whose end a toast has told, so that opening the page again does not tell it twice. */
const told = new Set<string>();

interface Props {
  readonly task: TaskEntry;
  /** The tests of the task, newest first. */
  readonly tests: readonly TestResult[];
  readonly shown: boolean;
}

/**
 * The tests run since the page was loaded, a button each with its status, the newest selected, and the calls of the
 * selected one, or why its run could not be read, with a button that reads it again, two of them compared, and a
 * button that saves those as cases. A toast tells when each ends, with the run it was recorded as and the calls it
 * made for real. Only the runs of the tests listed are held.
 */
export function TestResults({ task, tests, shown }: Props) {
  const say = useSay();
  const [answers, setAnswers] = useState<ReadonlyMap<string, RunAnswer>>(new Map());
  const [failures, setFailures] = useState<ReadonlyMap<string, WatchFailure>>(new Map());
  const { picked, setPicked, pair, setPair } = useNewestShown(tests);
  const selected = tests.find(test => test.runId === picked) ?? tests[0];
  const failure = selected && failures.get(selected.runId);
  const answered = (test: TestResult) => (answer: RunAnswer) => {
    setAnswers(held => listed(held, tests).set(test.runId, answer));
    if (answer.run.status === "running" || told.has(test.runId)) {
      return;
    }
    told.add(test.runId);
    say(endText(test.n, answer), "info");
  };
  return (
    <section aria-label="Results" className="flex flex-col gap-2">
      {runWatches({ tests, shown, answered, setFailures })}
      <h3 className="text-[13px] font-bold text-ink-2">Results</h3>
      {resultButtons({ tests, answers, selected, setPicked })}
      {failure && <ReadFailure what="The run" error={failure.error} onRetry={failure.retry} />}
      {selected && (!failure || answers.has(selected.runId)) && (
        <TestResultView key={selected.runId} test={selected} answer={answers.get(selected.runId)} />
      )}
      {tests.length > 1 && <TestCompare {...{ tests, answers, failures, pair, setPair }} />}
      <SaveTests key={tests[0]?.n} {...{ task, tests, answers }} compared={pair} />
    </section>
  );
}

/**
 * The test picked, none once a newer test is listed, so that the newest is selected, and the numbers of the tests
 * compared, the newest two at first and again after each new test.
 */
function useNewestShown(tests: readonly TestResult[]) {
  const newestPair = [tests[1]?.n, tests[0]?.n];
  const [picked, setPicked] = useState<string>();
  const [pair, setPair] = useState(newestPair);
  const [newest, setNewest] = useState(tests[0]?.runId);
  if (tests[0]?.runId !== newest) {
    setNewest(tests[0]?.runId);
    setPicked(undefined);
    setPair(newestPair);
  }
  return { picked, setPicked, pair, setPair };
}

interface Watches {
  readonly tests: readonly TestResult[];
  readonly shown: boolean;
  readonly answered: (test: TestResult) => (answer: RunAnswer) => void;
  readonly setFailures: Dispatch<SetStateAction<ReadonlyMap<string, WatchFailure>>>;
}

/** A watch of each test's run, which holds its answer or why it could not be read, of the tests listed only. */
function runWatches({ tests, shown, answered, setFailures }: Watches) {
  return tests.map(test => (
    <RunWatch
      key={test.runId}
      runId={test.runId}
      shown={shown}
      onAnswer={answered(test)}
      onFailure={failure => {
        setFailures(held => {
          const next = listed(held, tests);
          return failure ? next.set(test.runId, failure) : (next.delete(test.runId), next);
        });
      }}
    />
  ));
}
