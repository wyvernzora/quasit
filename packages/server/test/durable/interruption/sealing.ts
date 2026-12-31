import { onTestFinished, vi } from "vitest";

import * as seal from "../../../dist/durable/frames/seal.js";
import { readSchedule } from "../../../dist/durable/patient-read.js";

/** The conditions of a run that seals its result, which ends with `reason` if the runs close once that is sealed. */
export function watchedSealing(isClosing: boolean) {
  const running = new AbortController().signal;
  const reason = new Error("The runs close");
  const closed = AbortSignal.abort(reason);
  /** What happened from when the result began to be sealed. */
  const steps: string[] = [];
  const reading = {
    schedule: readSchedule,
    log: () => undefined,
    get closing() {
      if (steps.length > 0) {
        steps.push("asked whether to stop");
      }
      return isClosing && steps.includes("sealed") ? closed : running;
    },
  };
  /** Watch the next frame that is sealed. */
  const watch = () => {
    const { sealFrame } = seal;
    const spy = vi.spyOn(seal, "sealFrame");
    onTestFinished(() => {
      spy.mockRestore();
    });
    spy.mockImplementationOnce(async (...given) => {
      steps.push("sealing");
      const sealed = await sealFrame(...given);
      steps.push("sealed");
      return sealed;
    });
  };
  return { steps, reason, reading, watch };
}
