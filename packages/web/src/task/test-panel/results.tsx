import { useState } from "react";

import type { RunAnswer } from "../../api/client.js";
import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { ReadFailure } from "../../controls/read-failure.js";
import { statusLook } from "../../runs/status.js";
import { useSay } from "../../controls/toast.js";

import { RunWatch, type WatchFailure } from "./run-watch.js";
import { TestCompare } from "./compare/view.js";
import { endText, resultLabel } from "./outcome.js";
import { TestResultView } from "./result-view.js";
import type { TestResult } from "./store.js";

/** What is held for each test's run, of the tests listed only, so that a test no longer listed lets go of its run. */
const listed = <T,>(held: ReadonlyMap<string, T>, tests: readonly TestResult[]) =>
  new Map([...held].filter(([runId]) => tests.some(test => test.runId === runId)));

/** The tests whose end a toast has told, so that opening the page again does not tell it twice. */
const told = new Set<string>();

interface Props {
  /** The tests of the task, newest first. */
  readonly tests: readonly TestResult[];
  readonly shown: boolean;
}

/**
 * The tests run since the page was loaded, a button each with its status, the newest selected, and the calls of the
 * selected one, or why its run could not be read, with a button that reads it again, and two of them compared. A
 * toast tells when each ends, with the run it was recorded as and the calls it made for real. Only the runs of the
 * tests listed are held.
 */
export function TestResults({ tests, shown }: Props) {
  const say = useSay();
  const [answers, setAnswers] = useState<ReadonlyMap<string, RunAnswer>>(new Map());
  const [failures, setFailures] = useState<ReadonlyMap<string, WatchFailure>>(new Map());
  const [picked, setPicked] = useState<string>();
  const [newest, setNewest] = useState(tests[0]?.runId);
  if (tests[0]?.runId !== newest) {
    setNewest(tests[0]?.runId);
    setPicked(undefined);
  }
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
      {tests.map(test => (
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
      ))}
      <h3 className="text-[13px] font-bold text-ink-2">Results</h3>
      <div className="flex flex-wrap gap-1.5">
        {[...tests].reverse().map(test => {
          const look = statusLook(answers.get(test.runId)?.run.status ?? "running");
          return (
            <ConsoleButton
              key={test.runId}
              small
              aria-pressed={test === selected}
              className={test === selected ? "bg-selected hover:bg-selected" : undefined}
              onClick={() => {
                setPicked(test.runId);
              }}
            >
              <Icon name={look.icon} className={look.tone} />
              {resultLabel(test.n, answers.get(test.runId)?.run.status ?? "running")}
            </ConsoleButton>
          );
        })}
      </div>
      {failure && <ReadFailure what="The run" error={failure.error} onRetry={failure.retry} />}
      {selected && (!failure || answers.has(selected.runId)) && (
        <TestResultView key={selected.runId} test={selected} answer={answers.get(selected.runId)} />
      )}
      {tests.length > 1 && <TestCompare {...{ tests, answers, failures }} />}
    </section>
  );
}
