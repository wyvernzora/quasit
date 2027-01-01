import type { RunBudget } from "../budget/run.js";
import { hostRun } from "../call/dispatch.js";
import { acceptAnswer, askHost, type ChargeBytes, type HostAnswer, type HostCall } from "../call/execute-host.js";
import type { Snapshot } from "../snapshot-json.js";

import { byteCharge } from "./byte-charge.js";
import type { OpenCall, OpenedCall } from "./open-call.js";

interface Call extends Pick<HostCall, "alias" | "target"> {
  readonly path: string;
  readonly input: Snapshot;
}

/** What the call of a host tool does and costs, once it was admitted. */
export function hostCall(call: Call, budget: RunBudget) {
  const { path, alias, target, input } = call;
  const { charge, chargedBytes } = byteCharge();
  // An answered task has an account of its own, which its input was charged to as well.
  const ownRoom = (target.limits?.maxBytes ?? Infinity) - input.bytes;
  const debit = (bytes: number) => budget.debit("maxBytes", bytes) && bytes <= ownRoom;
  const answer = { chargedBytes, debit };
  const runsTool = target.mode === undefined || target.mode === "live";
  if (runsTool && target.source !== undefined) {
    return { answer, ...outsideCall(call, budget, charge) };
  }
  const run = ({ at }: OpenedCall) =>
    hostRun({ budget, onUncertainEffect: undefined, charge, issued: { path, at } }, alias, target, input)();
  // What the test plan answers or refuses has no effect that another call could follow on.
  return { answer, run, ...(!runsTool && { beginEarly: () => undefined }) };
}

/**
 * The call of a tool that a source listed, which acts outside of the run and may begin before its turn. Only in its turn
 * is it charged and is it known what it came to, since both depend on the calls before it.
 */
function outsideCall({ path, alias, target, input }: Call, budget: RunBudget, charge: ChargeBytes) {
  const { deadline } = budget;
  let hasBegun = false;
  const onBegin = () => {
    hasBegun = true;
  };
  let asked: Promise<HostAnswer> | undefined;
  const ask = (at: number) =>
    (asked ??= askHost({ alias, target, input: input.data, issued: { path, at }, onBegin }, budget, undefined));

  return {
    beginEarly: (call: OpenCall) => {
      call.beginEarly?.(ask);
    },
    hasBegun: () => hasBegun,
    run: async ({ at }: OpenedCall) => {
      // A stop comes before whatever the tool came to, which can have been long ago.
      const answer = await ask(at).finally(deadline.check.bind(deadline));
      return acceptAnswer({ alias, target }, answer, budget, charge);
    },
  };
}
