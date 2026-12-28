import type { RunAnswer } from "../../api/client.js";
import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { statusLook } from "../../runs/status.js";

import { resultLabel } from "./outcome.js";
import type { TestResult } from "./store.js";

interface ResultButtons {
  readonly tests: readonly TestResult[];
  readonly answers: ReadonlyMap<string, RunAnswer>;
  readonly selected: TestResult | undefined;
  readonly setPicked: (runId: string) => void;
}

/** A button for each test, oldest first, with its status, the selected one pressed. */
export function resultButtons({ tests, answers, selected, setPicked }: ResultButtons) {
  return (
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
  );
}
