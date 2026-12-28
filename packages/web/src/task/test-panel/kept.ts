import type { Modes } from "./modes.js";

/**
 * What a reload keeps of the modes: only the mocked answers, so that a reload never leaves a write armed. A target
 * with a kept answer is mocked again, and every other is a task that runs or a tool that is refused.
 */
export function keptAnswers(mocks: ReadonlyMap<string, string>, modes: Modes): Record<string, string> {
  return Object.fromEntries([...mocks].filter(([target]) => modes.get(target) === "mocked"));
}

/** The answers a reload starts from, which were kept by their own targets only, and their modes: each mocked. */
export function fromKept(answers: Readonly<Record<string, string>>) {
  const mocks: ReadonlyMap<string, string> = new Map(Object.entries(answers));
  const modes: Modes = new Map([...mocks.keys()].map(target => [target, "mocked"]));
  return { mocks, modes };
}
