import type { ToldRun } from "@quasit/api/internal";

import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";

import { resultLook } from "./outcome.js";
import type { WatchFailure } from "./run-watch.js";
import type { TestResult } from "./store.js";

interface ResultButtons {
  readonly tests: readonly TestResult[];
  readonly answers: ReadonlyMap<string, ToldRun>;
  readonly failures: ReadonlyMap<string, WatchFailure>;
  readonly selected: TestResult | undefined;
  readonly setPicked: (runId: string) => void;
}

/** A button for each test, oldest first, with its status, the selected one pressed. */
export function resultButtons({ tests, answers, failures, selected, setPicked }: ResultButtons) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {[...tests].reverse().map(test => {
        const look = resultLook(answers.get(test.runId), failures.get(test.runId));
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
            Test {String(test.n)}, {look.word}
          </ConsoleButton>
        );
      })}
    </div>
  );
}
