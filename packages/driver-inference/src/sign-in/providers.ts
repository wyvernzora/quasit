import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import type { CredentialFile } from "../credentials/file.js";

import { ProviderSignIn } from "./provider.js";

/** The providers of Pi that one can sign in to here, each of which has to give a code for that. */
const offered = [{ id: "openai-codex", name: "OpenAI Codex" }] as const;

export interface ModelProvider {
  /** Pi's ID of it, with which the ID of each of its models begins. */
  readonly id: string;
  readonly name: string;
  /** Absent where credentials are only kept in memory, since a sign-in would be lost with the process. */
  readonly signIn?: Pick<ProviderSignIn, "status" | "begin" | "stop" | "signOut">;
}

export const providersOf = (pi: ModelRuntime, stored: CredentialFile | undefined) =>
  offered.map(provider => ({ ...provider, ...(stored && { signIn: new ProviderSignIn(pi, stored, provider.id) }) }));
