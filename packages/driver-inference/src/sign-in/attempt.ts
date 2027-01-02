import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { CredentialSynchronizationError } from "@earendil-works/pi-coding-agent";
import { ModelsError } from "@earendil-works/pi-ai";

/** Pi tells a refusal from an outage by its text alone, which can quote the provider, so both are `unavailable`. */
export type SignInOutcome = "signed_in" | "expired" | "stopped" | "unavailable" | "unstored";

/** What a person enters at the address, on any machine, until it ends. */
export interface DeviceCode {
  readonly userCode: string;
  readonly address: string;
  /** In milliseconds since the epoch. */
  readonly endsAt: number;
}

type Interaction = Parameters<ModelRuntime["login"]>[2];

/** How long a provider has to give a code: short enough for a caller that gives up after 30 seconds to hear of it. */
const codeMs = 20_000;
/** For a provider that does not say how long its code holds, as long as that of OpenAI Codex does. */
const usualSeconds = 15 * 60;
/** An attempt ends this much before its code, as Pi tells that a code has ended by a text alone. */
const leadMs = 1_000;

const deviceCode = "device_code";

/** Chooses the code among the methods of a provider. Whatever else is asked, nobody is there to answer. */
const answerPrompt: Interaction["prompt"] = prompt =>
  prompt.type === "select" && prompt.options.some(({ id }) => id === deviceCode)
    ? Promise.resolve(deviceCode)
    : Promise.reject(new Error("A sign-in can only be made with a code"));

/** One sign-in, from the request for a code until a credential is stored or it is known that none will be. */
export class Attempt {
  /** Nothing if it ends before there is one. */
  readonly code: Promise<DeviceCode | undefined>;
  /** It never rejects. */
  readonly over: Promise<SignInOutcome>;
  endsAt: number | undefined;
  outcome: SignInOutcome | undefined;
  readonly #ending = new AbortController();

  constructor(login: (interaction: Interaction) => Promise<unknown>) {
    const given = Promise.withResolvers<DeviceCode | undefined>();
    let late = this.#endIn(codeMs, "unavailable");
    const notify: Interaction["notify"] = event => {
      if (this.#ending.signal.aborted) {
        // A connection that goes on after the end can still bring a code, whose timer would keep the process.
        return;
      }
      if (event.type === "device_code") {
        clearTimeout(late);
        const heldMs = (event.expiresInSeconds ?? usualSeconds) * 1000 - leadMs;
        late = this.#endIn(heldMs, "expired");
        this.endsAt = Date.now() + heldMs;
        given.resolve({ userCode: event.userCode, address: event.verificationUri, endsAt: this.endsAt });
      } else if (event.type === "auth_url") {
        // Only a browser on this machine could come back from there.
        this.end("unavailable");
      }
    };
    this.code = given.promise;
    this.over = this.#outcomeOf(login({ signal: this.#ending.signal, prompt: answerPrompt, notify })).then(outcome => {
      clearTimeout(late);
      this.outcome = outcome;
      given.resolve(undefined);
      return outcome;
    });
  }

  /** Nothing is stored after this. What was stored just before it stays, and then it is a sign-in all the same. */
  end(outcome: SignInOutcome) {
    this.#ending.abort(outcome);
  }

  #endIn(ms: number, outcome: SignInOutcome) {
    return setTimeout(() => {
      this.end(outcome);
    }, ms);
  }

  async #outcomeOf(login: Promise<unknown>): Promise<SignInOutcome> {
    const { signal } = this.#ending;
    try {
      await login;
      return "signed_in";
    } catch (error) {
      if (error instanceof CredentialSynchronizationError) {
        // The credential is stored. Each session looks there itself.
        return "signed_in";
      }
      if (signal.aborted) {
        return signal.reason as SignInOutcome;
      }
      return error instanceof ModelsError ? "unstored" : "unavailable";
    }
  }
}
