import { codes } from "@quasit/core";

import type { FrameBodies } from "../../frames/kinds.js";
import { stepTags } from "../../step-name.js";
import type { RunTrace, ShownStep } from "../inspect/trace.js";

import type { CloseFact, InvocationFact, RunFact } from "./facts.js";
import { type Draft, Requests } from "./requests.js";

/**
 * What the saved steps of a run tell, in their order. What they say of messages is in the facts only if the run's
 * conversation may be shown. Of a call that failed they tell the code and what its tool reported, never the message.
 */
export function factsOfTrace({ steps, incomplete }: RunTrace, showsConversation: boolean): RunFact[] {
  const facts = new StepFacts(showsConversation);
  for (const step of steps) {
    facts.add(step);
  }
  // A result comes right after its call, so of a run that was not read to its end only that of the last step can follow.
  const cutAt = incomplete.includes("limit") ? steps.at(-1)?.path : undefined;
  return facts.end(!incomplete.includes("active"), cutAt);
}

class StepFacts {
  readonly #showsConversation: boolean;
  readonly #facts: RunFact[] = [];
  /** By the path of the task that asks. */
  readonly #requests = new Map<string, Requests>();
  /** The calls that could reach something outside of the run, and have no end yet. */
  readonly #unanswered = new Map<string, Draft<InvocationFact>>();

  constructor(showsConversation: boolean) {
    this.#showsConversation = showsConversation;
  }

  add(step: ShownStep) {
    if ("failure" in step) {
      return;
    }
    const { path, tag, body } = step;
    if ("driver" in body) {
      this.#open(path, body, tag === stepTags.leafOpen && canReachOutside(body));
    } else if ("kept" in body) {
      this.#facts.push(...this.#requestsOf(path).ask(body));
    } else if ("requests" in body) {
      this.#requestsOf(path).answer(body);
    } else if ("status" in body) {
      this.#end(path, body);
    }
  }

  end(hasEnded: boolean, cutAt: string | undefined) {
    for (const requests of this.#requests.values()) {
      requests.nameCalls();
    }
    for (const [path, call] of hasEnded ? this.#unanswered : []) {
      if (path !== cutAt) {
        call.uncertainEffect = true;
      }
    }
    return this.#facts;
  }

  #open(path: string, { at, name, target, driver, input }: FrameBodies["open"], reachesOutside: boolean) {
    const call: Draft<InvocationFact> = { type: "invocation", path, at, name, ...(target && { target }), driver };
    if (input !== undefined) {
      call.input = { captured: true, value: input };
    }
    if (reachesOutside) {
      this.#unanswered.set(path, call);
    }
    this.#requests.get(callerOf(path))?.called(call);
    this.#facts.push(call);
  }

  #end(path: string, body: FrameBodies["result"] | FrameBodies["close"]) {
    const call = this.#unanswered.get(path);
    if (call && ("handedOff" in body || (call.driver === "host" && mayFollowChange(body)))) {
      call.uncertainEffect = true;
    }
    this.#unanswered.delete(path);
    this.#facts.push(closeFact(path, body));
  }

  #requestsOf(path: string) {
    const caller = callerOf(path);
    const requests = this.#requests.get(caller) ?? new Requests(caller, this.#showsConversation);
    this.#requests.set(caller, requests);
    return requests;
  }
}

/**
 * Whether the server can have stored a change whose call failed with this. Its time can end while that is committed, and
 * the answer is charged and held to the limit of the run's bytes only after it. A call that was cancelled, or is over a
 * limit without a charge, never had its turn.
 */
const mayFollowChange = (body: FrameBodies["result"] | FrameBodies["close"]) =>
  "error" in body &&
  (body.error === codes.timeout || (body.error === codes.limit && "chargedBytes" in body && body.chargedBytes > 0));

const callerOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

/** Whether the call of a tool could change something that is not of its run alone. */
function canReachOutside({ input, mode, driver, readOnly }: FrameBodies["open"]) {
  // Only a call that was refused before it could run has no input, and a test answers each that is not live.
  if (input === undefined || (mode !== undefined && mode !== "live")) {
    return false;
  }
  // The server's own tools act on a private state in every test. What another tool says of itself is not proven.
  return driver !== "host" || (mode === undefined && !readOnly);
}

function closeFact(path: string, body: FrameBodies["result"] | FrameBodies["close"]): CloseFact {
  const { status } = body;
  // The result of a tool has the time at which its call was issued.
  const place = { type: "close" as const, path, ...(!("chargedBytes" in body) && { at: body.at }) };
  if (status === "succeeded") {
    return { ...place, status, output: { captured: true, value: body.output } };
  }
  const { error, errorText } = body;
  return {
    ...place,
    status,
    error,
    ...(errorText !== undefined && { errorText: { captured: true, value: errorText } }),
  };
}
