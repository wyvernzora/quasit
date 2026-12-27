import { useState } from "react";

import { useStored } from "./hooks.js";
import { isKeptTest, type KeptTest } from "./stored.js";
import { fromKept, keptAnswers, type Modes, type TestMode } from "./test-modes.js";

const empty: KeptTest = { input: "{}", answers: {} };

/**
 * What a task's test panel holds as typed: the input, the mode of each target and the answer written for each. The
 * input and the answers of the mocked targets are kept in `localStorage` per task, as the editor keeps its test plan;
 * the modes are not, so after a reload a target is mocked when its answer was kept, and otherwise a task runs and a
 * tool is refused.
 */
export function useTestPlan(task: string) {
  const [kept, setKept] = useStored<KeptTest>("quasit.test." + task, empty, isKeptTest);
  const [start] = useState(() => fromKept(kept.answers));
  const [modes, setModes] = useState<Modes>(start.modes);
  const [mocks, setMocks] = useState<ReadonlyMap<string, string>>(start.mocks);
  const change = (nextModes: Modes, nextMocks: ReadonlyMap<string, string>) => {
    setModes(nextModes);
    setMocks(nextMocks);
    setKept({ input: kept.input, answers: keptAnswers(nextMocks, nextModes) });
  };
  return {
    input: kept.input,
    modes,
    mocks,
    setInput: (input: string) => {
      setKept({ ...kept, input });
    },
    /** Set a target's mode; a target mocked for the first time answers `{}`. */
    setMode: (target: string, mode: TestMode) => {
      const fresh = mode === "mocked" && !mocks.has(target);
      change(new Map(modes).set(target, mode), fresh ? new Map(mocks).set(target, "{}") : mocks);
    },
    setMock: (target: string, text: string) => {
      change(modes, new Map(mocks).set(target, text));
    },
  };
}
