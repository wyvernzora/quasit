import { beginSignIn, listProviders, signOut as askToSignOut, stopSignIn } from "@quasit/api/internal";
import type { ModelProvider, SignInCode } from "@quasit/api/internal";

import { describe, via } from "../api/client.js";
import { createStore, type Read } from "../saved/store.js";

/** What this page did last at a provider: a sign-in, whose code no list tells, or a sign-out. */
export type Done = SignInCode | "signed_out";

interface Providers extends Read<readonly ModelProvider[]> {
  readonly done: Readonly<Record<string, Done | undefined>>;
}

const pollMs = 3_000;
let latest = 0;
let pending = 0;

const { store, set } = createStore<Providers>({ done: {} }, () => {
  void refresh();
  const timer = setInterval(() => {
    if (pending === 0 && document.visibilityState === "visible") {
      void refresh();
    }
  }, pollMs);
  return () => {
    clearInterval(timer);
  };
});

/** What the server tells of its providers, asked every few seconds while somebody listens. */
export const providers = store;

/** Ask now. Only the answer to the latest request counts. */
export async function refresh() {
  const request = ++latest;
  pending++;
  const told = await listProviders({ via }).then(
    list => ({ value: list.providers }),
    (error: unknown) => ({ error: describe(error) }),
  );
  pending--;
  if (request === latest) {
    const { value, done } = store.snapshot();
    set({ ...(value && { value }), done, ...told });
  }
}

/** Shows how a provider stands by the answer of a command, which holds also if the read after it fails. */
function show(providerId: string, changed: (before: ModelProvider) => ModelProvider, done?: Done) {
  const { value, ...read } = store.snapshot();
  set({
    ...read,
    ...(value && { value: value.map(one => (one.providerId === providerId ? changed(one) : one)) }),
    ...(done && { done: { ...read.done, [providerId]: done } }),
  });
}

/** Ends once it is known how the provider stands after `work`, and answers why that failed, if it did. */
async function carryOut(work: () => Promise<void>) {
  const refusal = await work().then(() => undefined, describe);
  await refresh();
  return refusal;
}

export const signIn = (providerId: string) =>
  carryOut(async () => {
    const { done, ...read } = store.snapshot();
    // What came before says nothing of this one, also if it gets no code.
    set({ ...read, done: { ...done, [providerId]: undefined } });
    const code = await beginSignIn(providerId, {}, { via });
    const attempt = { state: "under_way", endsAt: code.endsAt } as const;
    show(providerId, before => ({ ...before, attempt }), code);
  });

export const cancel = (providerId: string) =>
  carryOut(async () => {
    const stopped = await stopSignIn(providerId, {}, { via });
    show(providerId, () => stopped);
  });

export const signOut = (providerId: string) =>
  carryOut(async () => {
    const signedOut = await askToSignOut(providerId, {}, { via });
    show(providerId, () => signedOut, "signed_out");
  });
