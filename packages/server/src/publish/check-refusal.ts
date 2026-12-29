import type { CheckAnswer, CheckSummary } from "@quasit/api";

import { Refusal } from "../pull/answer.js";

/** A publish the check refused, with what the check found, and a reason that names a file but quotes no text. */
export class CheckRefusal extends Refusal {
  readonly check: CheckSummary;
  constructor({ ok, diagnostics, unreachable, unusable, unverified, references, unreferenced }: CheckAnswer) {
    const count = String(diagnostics.length) + (diagnostics.length === 1 ? " problem" : " problems");
    super("rejected", `The check found ${count}, the first in ${diagnostics[0]?.file ?? "the workspace"}`);
    this.check = { ok, diagnostics, unreachable, unusable, unverified, references, unreferenced };
  }
}
