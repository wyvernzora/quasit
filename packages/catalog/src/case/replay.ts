import type { Case } from "./file.js";

/**
 * The body of `POST /runs` that replays a case of the task `task`: a test run with the case's input and answers and
 * nothing live, whatever the case names.
 */
export const replayBody = (task: string, { input, answers }: Case) => ({
  task,
  input,
  test: Object.keys(answers).length > 0 ? { answers } : {},
});
