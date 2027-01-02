import { useState } from "react";

import { useStored } from "../../reads/hooks.js";
import { isKeptTest, type KeptTest } from "../../reads/stored.js";

import type { Allowance, Allowances } from "./allowances.js";
import { fromKept, keptAnswers } from "./kept.js";
import type { Modes, TestMode } from "./modes.js";
import type { RecordedAnswers, RunSource } from "./recorded.js";
import { takeSource } from "./pins.js";

const empty: KeptTest = { input: "{}", answers: {} };

function useAllowances() {
  const [allowances, setAllowances] = useState<Allowances>(new Map());
  const allow = (taskId: string, changed: Allowance) => {
    setAllowances(new Map(allowances).set(taskId, { ...allowances.get(taskId), ...changed }));
  };
  return { allowances, allow };
}

/**
 * What a task's test panel holds as typed. The input and the answers of the mocked targets are kept in `localStorage`
 * for each task. The modes are not, so after a reload or a return to the task's page a target is mocked when its answer
 * was kept, and otherwise a task runs and a tool is refused. Neither is what a model may be asked.
 */
export function useTestPlan(taskId: string) {
  const [kept, setKept] = useStored<KeptTest>("quasit.test." + taskId, empty, isKeptTest);
  const [start] = useState(() => fromKept(kept.answers));
  const [modes, setModes] = useState<Modes>(start.modes);
  const [mocks, setMocks] = useState<ReadonlyMap<string, string>>(start.mocks);
  const [pins, setPins] = useState<ReadonlySet<string>>(new Set());
  const change = (nextModes: Modes, nextMocks: ReadonlyMap<string, string>, input = kept.input) => {
    setModes(nextModes);
    setMocks(nextMocks);
    setKept({ input, answers: keptAnswers(nextMocks, nextModes) });
  };
  const pin = (targets: readonly string[]) => {
    setPins(new Set([...pins, ...targets]));
    change(new Map([...modes, ...targets.map(target => [target, "pinned"] as const)]), mocks);
  };
  return {
    ...{ input: kept.input, modes, mocks, pins, pin, ...useAllowances() },
    take: (source: RunSource, recorded: RecordedAnswers) => {
      const taken = takeSource(source, recorded, mocks);
      setPins(new Set(taken.modes.keys()));
      change(taken.modes, taken.mocks, taken.input);
    },
    setInput: (input: string) => {
      setKept({ ...kept, input });
    },
    /** Set a target's mode, pinning it as the offer does; a target mocked for the first time answers `{}`. */
    setMode: (target: string, mode: TestMode) => {
      const isFresh = mode === "mocked" && !mocks.has(target);
      if (mode === "pinned") {
        pin([target]);
      } else {
        change(new Map(modes).set(target, mode), isFresh ? new Map(mocks).set(target, "{}") : mocks);
      }
    },
    setMock: (target: string, text: string) => {
      change(modes, new Map(mocks).set(target, text));
    },
  };
}

export type Panel = ReturnType<typeof useTestPlan>;
