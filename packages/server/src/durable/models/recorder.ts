import type { Sender } from "@quasit/connections";
import {
  codes,
  type DriverEvent,
  type Invocation,
  type JsonObject,
  QuasitError,
  type TaskDriver,
  type TaskRevision,
} from "@quasit/core";
import type { InferenceInvocation, ModelRecorder, ModelRequest, SendRequest } from "@quasit/driver-inference";

import { type ModelAsk, retryReasons } from "../frames/model.js";
import type { Stoppable } from "../host/attempt.js";
import { maxModelBytes } from "../journal/ceilings.js";

import { type Attempted, chargingGate, type Spending } from "./gate.js";
import { newInEach } from "./request.js";
import { guardedTransport } from "./transport.js";

/** What the tasks of one execution of a run ask models with. */
export interface AskingModels extends Spending {
  readonly sender: Pick<Sender, "send">;
  /** The tasks of the run by their names. */
  readonly tasks: ReadonlyMap<string, TaskRevision>;
  /** What the run may spend on the request. Throws if that is nothing. */
  readonly allowanceOf: (
    request: Pick<ModelRequest, "provider" | "model">,
    task: TaskRevision,
  ) => Attempted["allowance"];
}

/**
 * The inference driver for one attempt at a run. Each request of a task to a model is a step of the run, which is
 * stored, charged and checked before it is sent.
 */
export const recordedInference = (driver: TaskDriver, asking: AskingModels, run: Stoppable): TaskDriver => ({
  versions: driver.versions,
  open: async (artifact, contract, invocation) => {
    const task = asking.tasks.get(contract.name);
    if (!task || !invocation.ask) {
      throw new Error("Only a task of the run can ask a model, and only for its journal");
    }
    return driver.open(artifact, contract, recorded(invocation, invocation.ask, { ...asking, task, run }));
  },
  close: () => driver.close(),
});

interface Asker extends AskingModels {
  readonly task: TaskRevision;
  readonly run: Stoppable;
}

const bounds = { maxDeltaBytes: maxModelBytes, maxResponseBytes: maxModelBytes };

function recorded(invocation: Invocation, ask: NonNullable<Invocation["ask"]>, asker: Asker): InferenceInvocation {
  const newIn = newInEach();
  let retry: ModelAsk["retry"];
  const record: ModelRecorder["record"] = async (request, send) => {
    const input = newIn(request, retry);
    retry = undefined;
    refuseLarge(input);
    const { provider, model, attempt } = request;
    const allowance = asker.allowanceOf(request, asker.task);
    return ask({ target: `${provider}/${model}`, input: input as unknown as JsonObject }, issued =>
      sendGuarded(asker, { invocation, issued, attempt, allowance }, send),
    );
  };
  return {
    ...invocation,
    get limits() {
      return invocation.limits;
    },
    emit: event => {
      retry = retryOf(event) ?? retry;
      invocation.emit(event);
    },
    recorder: { bounds, record },
  };
}

async function sendGuarded({ sender, run, ...spending }: Asker, attempted: Attempted, send: SendRequest) {
  const { gate, settle } = chargingGate(spending, run, attempted);
  let settled: Promise<void> | undefined;
  const onTokens = (tokens: number) => {
    settled = settle(tokens);
  };
  const transport = guardedTransport(sender, gate);
  try {
    return await send({ transport, onTokens });
  } finally {
    await transport.leave();
    // Before the answer is stored, after which nothing tells them any more.
    await settled;
  }
}

const retryOf = (event: DriverEvent) =>
  event.type === "retry" ? retryReasons.find(reason => reason === event.reason) : undefined;

/** Before the request has a step, which could not be stored. */
function refuseLarge(ask: ModelAsk) {
  if (Buffer.byteLength(JSON.stringify(ask)) > maxModelBytes) {
    throw new QuasitError(codes.limit, "A request to a model is too large to be recorded");
  }
}
