import type { CheckFailure } from "../result.js";

/** Why a selection is not checked. It says nothing of what its authors wrote. */
export class CheckRefusal extends Error {
  override name = "CheckRefusal";

  constructor(readonly reason: CheckFailure) {
    super(reason);
  }
}
