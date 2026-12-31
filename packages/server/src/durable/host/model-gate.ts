import { codes, QuasitError } from "@quasit/core";

import { modelRequestReserver } from "../admission/model-grants.js";
import type { ModelGrant, ModelRequest } from "../frames/kinds.js";

/** One attempt to send a request, a repeated one included. */
interface Attempt<Credential, Answer> {
  /** What is sent, by the task on whose behalf it is, whether for a turn of its conversation or to shorten that. */
  readonly request: ModelRequest;
  readonly credential: () => Promise<Credential>;
  /** Gets the request that was checked. */
  readonly send: (credential: Credential, request: ModelRequest) => Promise<Answer>;
}

/**
 * Lets the requests of one test run through that its grants are for, all tasks of the run over one balance. An attempt
 * without a grant for exactly its names, or whose grant is spent, fails before its credential is asked for. Each attempt
 * takes one request off the grant, also one that fails. Its tokens are known only afterwards, so those under way can pass
 * the ceiling together. One that was sent and never tells its tokens spends the grant.
 *
 * This is no filter of what `send` throws, which is thrown again as it is, since the driver that sends has to see it.
 * That can hold anything the provider said.
 */
export function modelGate(grants: readonly ModelGrant[]) {
  const reserve = modelRequestReserver(grants);
  return async <Credential, Answer extends { readonly tokens?: number }>(attempt: Attempt<Credential, Answer>) => {
    // Once and before anything is awaited, so that whoever changes the attempt after that changes nothing here.
    const { credential: lookUp, send } = attempt;
    const request = { ...attempt.request };
    const settle = reserve(request);
    // Nothing was sent, so no tokens were used unless it is.
    let tokens = 0;
    try {
      const credential = await credentialFrom(lookUp);
      tokens = Number.NaN;
      const answer = await send(credential, request);
      tokens = answer.tokens ?? Number.NaN;
      return answer;
    } finally {
      settle(tokens);
    }
  };
}

/** Of a failure of the lookup nothing is told, since that could hold a credential. */
async function credentialFrom<Credential>(lookUp: () => Promise<Credential>) {
  try {
    return await lookUp();
  } catch {
    throw new QuasitError(codes.unavailable, "No credential for this model request");
  }
}
