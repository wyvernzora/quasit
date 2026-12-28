import type { CallPath } from "./call-paths.js";
import { jsonObject } from "./json-object.js";
import { modeOf, type Modes } from "./modes.js";
import type { Entry } from "./recorded.js";

interface Mocked {
  readonly rows: readonly CallPath[];
  readonly modes: Modes;
  readonly mocks: ReadonlyMap<string, string>;
  readonly answers: Map<string, readonly Entry[]>;
}

/** Adds each mocked target's answer to `answers`, unless it is pinned, and gives why each answer that is not valid is refused. */
export function addMockAnswers({ rows, modes, mocks, answers }: Mocked) {
  const mockErrors = new Map<string, string>();
  for (const row of rows) {
    const { target } = row.node;
    if (modeOf(row, modes) !== "mocked" || answers.has(target)) {
      continue;
    }
    const answer = jsonObject(mocks.get(target) ?? "{}");
    if ("value" in answer) {
      answers.set(target, [{ output: answer.value }]);
    } else {
      mockErrors.set(target, answer.error);
    }
  }
  return mockErrors;
}
