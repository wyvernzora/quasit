import type { ChargeBytes } from "../call/execute-host.js";

/** Charges the bytes of one payload, and keeps how many were taken. */
export function byteCharge() {
  let chargedBytes = 0;
  const charge: ChargeBytes = (account, bytes) => {
    // A value that repeats an object can count more than any safe integer. The largest one is over what every account
    // has left, since the root's own input was charged to the run before.
    account.charge("maxBytes", Math.min(bytes, Number.MAX_SAFE_INTEGER), taken => {
      chargedBytes = taken;
    });
  };
  return {
    charge,
    /** Zero until something was charged, also when it was over a limit. */
    chargedBytes: () => chargedBytes,
  };
}
