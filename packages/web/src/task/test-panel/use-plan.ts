import { useState } from "react";

import { useStored } from "../../reads/hooks.js";
import { isKeptTest, type KeptTest } from "../../reads/stored.js";

import { newTest, type Source } from "./recorded.js";
import { fromKept, keptAnswers } from "./kept.js";
import type { Modes, TestMode } from "./modes.js";
import { pinAll, takeSource, unpinAll } from "./pins.js";

const empty: KeptTest = { input: "{}", answers: {} };

/**
 * What a task's test panel holds as typed: the input, the mode of each target and the answer written for each. The
 * input and the answers of the mocked targets are kept in `localStorage` per task;
 * the modes are not, so after a reload or a return to the task's page a target is mocked when its answer was kept, and
 * otherwise a task runs and a tool is refused. Neither are the targets pinned since a run or a case was chosen, whose answers come from it.
 */
export function useTestPlan(task: string) {
  const [kept, setKept] = useStored<KeptTest>("quasit.test." + task, empty, isKeptTest);
  const [start] = useState(() => fromKept(kept.answers));
  const [modes, setModes] = useState<Modes>(start.modes);
  const [mocks, setMocks] = useState<ReadonlyMap<string, string>>(start.mocks);
  const [pins, setPins] = useState<ReadonlySet<string>>(new Set());
  const change = (nextModes: Modes, nextMocks: ReadonlyMap<string, string>, input = kept.input) => {
    setModes(nextModes);
    setMocks(nextMocks);
    setKept({ input, answers: keptAnswers(nextMocks, nextModes) });
  };
  return planActions({ kept, setKept, modes, mocks, pins, setPins, change });
}

interface PlanState {
  readonly kept: KeptTest;
  readonly setKept: (kept: KeptTest) => void;
  readonly modes: Modes;
  readonly mocks: ReadonlyMap<string, string>;
  readonly pins: ReadonlySet<string>;
  readonly setPins: (pins: ReadonlySet<string>) => void;
  readonly change: (modes: Modes, mocks: ReadonlyMap<string, string>, input?: string) => void;
}

function planActions({ kept, setKept, modes, mocks, pins, setPins, change }: PlanState) {
  const pin = (targets: readonly string[]) => {
    const next = pinAll({ modes, pins }, targets);
    setPins(next.pins);
    change(next.modes, mocks);
  };
  return {
    input: kept.input,
    modes,
    mocks,
    pins,
    pin,
    /** Set every pinned target to its default again, once what their answers come from is dropped. */
    unpin: () => {
      const next = unpinAll({ modes, pins });
      setPins(next.pins);
      change(next.modes, mocks);
    },
    /** Take the input and answers of what was chosen, as `takeSource` says; a new test keeps no answer typed before. */
    take: (source: Source) => {
      const taken = takeSource(source, source === newTest ? undefined : mocks);
      setPins(taken.pins);
      change(taken.modes, taken.mocks, taken.input ?? kept.input);
    },
    setInput: (input: string) => {
      setKept({ ...kept, input });
    },
    /** Set a target's mode, pinning it as the offer does; a target mocked for the first time answers `{}`. */
    setMode: (target: string, mode: TestMode) => {
      const fresh = mode === "mocked" && !mocks.has(target);
      if (mode === "pinned") {
        pin([target]);
      } else {
        change(new Map(modes).set(target, mode), fresh ? new Map(mocks).set(target, "{}") : mocks);
      }
    },
    setMock: (target: string, text: string) => {
      change(modes, new Map(mocks).set(target, text));
    },
  };
}
