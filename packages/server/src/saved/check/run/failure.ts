import { codes, QuasitError } from "@quasit/core";

import type { CheckFailure } from "../result.js";

/** The host failed, so nothing is known of what was to be checked, and nothing is stored. */
export class CheckUnavailable extends QuasitError {
  override name = "CheckUnavailable";

  constructor(
    message: string,
    readonly reason: CheckFailure,
  ) {
    super(codes.unavailable, `${message}: ${reason}`);
  }
}
