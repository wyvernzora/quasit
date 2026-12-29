import type { CaseResult } from "../../src/cases/results.js";
import type { ReviewCase } from "../../src/review/cases/listed.js";

import { savedCase } from "./saved-cases.js";

/** The case `file` that stands at `result`, which the draft does not hold. */
export const reviewCase = (file: string, result: CaseResult, text?: string): ReviewCase => ({
  ...{ saved: savedCase(file, text), result, mark: undefined },
});
