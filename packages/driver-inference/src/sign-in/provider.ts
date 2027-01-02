import { CredentialSynchronizationError, type ModelRuntime } from "@earendil-works/pi-coding-agent";

import { codes, QuasitError } from "@quasit/core";

import { type CredentialFile, DamagedCredentials } from "../credentials/file.js";

import { Attempt, type DeviceCode, type SignInOutcome } from "./attempt.js";

interface SignInStatus {
  /**
   * Whether a credential is stored. Only a request shows whether the provider still takes it. It is not known where
   * the file or its entry is damaged, which the next sign-in replaces, or cannot be read, which no sign-in changes.
   */
  readonly state: "signed_in" | "signed_out" | "damaged" | "unreadable";
  /** The newest one of this process. It is under way without an `outcome`, and has no `endsAt` before its code. */
  readonly attempt?: { readonly endsAt?: number; readonly outcome?: SignInOutcome };
}

/** The sign-in of one provider, of which one at a time is under way. */
export class ProviderSignIn {
  #attempt: Attempt | undefined;
  #isClosed = false;

  constructor(
    private readonly pi: ModelRuntime,
    private readonly stored: CredentialFile,
    private readonly providerId: string,
  ) {}

  async status(): Promise<SignInStatus> {
    // Before the credential is looked for, which is stored by the time that an attempt is over.
    const { endsAt, outcome } = this.#attempt ?? {};
    const attempt = this.#attempt && { ...(endsAt !== undefined && { endsAt }), ...(outcome && { outcome }) };
    return { state: await this.#state(), ...(attempt && { attempt }) };
  }

  async #state() {
    try {
      return (await this.stored.read(this.providerId)) ? "signed_in" : "signed_out";
    } catch (error) {
      return error instanceof DamagedCredentials ? "damaged" : "unreadable";
    }
  }

  /**
   * End the sign-in before, and ask the provider for a code. The sign-in goes on after that, and `onEnded` hears once
   * what came of it, also where there never was a code. A credential that is stored serves until there is another.
   *
   * @throws If the provider gives no code within 20 seconds or the sign-in is ended before.
   */
  async begin(onEnded: (outcome: SignInOutcome) => void): Promise<DeviceCode> {
    if (this.#isClosed) {
      throw new QuasitError(codes.closed, "The driver is closed");
    }
    this.#attempt?.end("stopped");
    const attempt = new Attempt(interaction => this.pi.login(this.providerId, "oauth", interaction));
    this.#attempt = attempt;
    // What goes wrong in the caller is no part of the sign-in, and a rejection that nobody handles ends the process.
    void attempt.over.then(onEnded).catch(() => undefined);
    const code = await attempt.code;
    if (!code) {
      throw new QuasitError(codes.unavailable, "There is no code to sign in with");
    }
    return code;
  }

  /** End what is under way, and wait until nothing of it can be stored any more. */
  async stop() {
    this.#attempt?.end("stopped");
    await this.#attempt?.over;
  }

  /** @throws If the credential could not be removed. */
  async signOut() {
    this.#attempt?.end("stopped");
    try {
      // Pi runs it once the sign-in is over, so nothing may be waited for in between: another could begin.
      await this.pi.logout(this.providerId);
    } catch (error) {
      if (error instanceof CredentialSynchronizationError) {
        // The credential is removed. Each session looks there itself.
        return;
      }
      throw new QuasitError(codes.unavailable, "The credential could not be removed");
    }
  }

  close() {
    this.#isClosed = true;
    return this.stop();
  }
}
