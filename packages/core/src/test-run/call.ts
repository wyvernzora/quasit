import type { BoundTool, HostBinding } from "../bind/tools.js";
import { codes, QuasitError } from "../errors.js";
import type { JsonObject } from "../json.js";
import type { pinCall } from "../bind/pin.js";
import type { RunBudget } from "../budget/run.js";
import { ToolError } from "../tools/error.js";

import type { CallMode, CallModes } from "./plan.js";

/**
 * An answered call, a task's included, runs as a host tool whose operation returns the answer, so its input and the
 * answer are checked against the target's contract and charged against the budget exactly as a real call's are. The
 * trace still names the task and its revision, and the call is charged by the task's own limits.
 */
function substitute(target: BoundTool, mode: CallMode, output: JsonObject): BoundTool {
  const execute = () => Promise.resolve(output);
  if (!("task" in target)) {
    return { ...target, mode, tool: { ...target.tool, execute } };
  }
  const { manifest, revision } = target.task;
  const { name, description, driver, input, output: result } = manifest;
  const contract = { name, description, input, output: result };
  const { limits } = manifest;
  return { tool: { contract, driver, execute }, input: target.input, output: target.output, mode, revision, limits };
}

/**
 * Apply a test run's rule to a call, on the input the target would receive: an answer, a task that runs, a live host
 * call, or a refused one. Without a plan the call is untouched.
 */
export function testCall(call: ReturnType<typeof pinCall>, modes: CallModes | undefined): ReturnType<typeof pinCall> {
  const { target, input } = call;
  if (!modes) {
    return call;
  }
  const name = "task" in target ? target.task.manifest.name : target.tool.contract.name;
  const answer = modes.answer(name, input.data);
  if (answer) {
    return { input, target: substitute(target, answer.mode, answer.output) };
  }
  if ("task" in target) {
    return call;
  }
  return { input, target: { ...target, mode: modes.live(name) ? "live" : "refused" } };
}

/**
 * A refused call fails as a tool that reported why, and never reaches the tool. The text its caller reads, capped as any
 * tool's, costs bytes like an output. The target comes last, so a long one loses only its end to the cap.
 */
export function refuse(target: HostBinding, budget: RunBudget): never {
  const { name } = target.tool.contract;
  const reported = new ToolError("Refused in a test run. Name it in live or give it an answer: " + name);
  budget.charge("maxBytes", Buffer.byteLength(reported.message));
  throw new QuasitError(codes.tool, "Refused in a test run: " + name, { cause: reported });
}
