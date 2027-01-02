import { useRef, useState } from "react";

import type { ModelProvider, SignInCode } from "@quasit/api/internal";

import { ConsoleButton } from "../controls/button.js";
import { Chip } from "../controls/chip.js";
import { useSay } from "../controls/toast.js";

import { CodeBox, untilText } from "./code-box.js";
import { cancel, type Done, signIn, signOut } from "./providers.js";
import { SignOutButton } from "./sign-out.js";

const unknown = (
  <Chip tone="warn" icon="broken">
    Not known
  </Chip>
);

const states = {
  signed_in: (
    <Chip tone="ok" icon="ok">
      Signed in
    </Chip>
  ),
  signed_out: <Chip icon="off">Signed out</Chip>,
  damaged: unknown,
  unreadable: unknown,
  not_offered: <Chip tone="note">Not offered</Chip>,
} as const;

/** What a person has to know of a state before anything is done there. */
const notes: Partial<Record<ModelProvider["state"], string>> = {
  damaged:
    "What the server stored of the sign-in is damaged, so it is not known whether somebody is signed in. A new sign-in replaces it. If the whole file is damaged, the sign-ins of all other providers in it are lost.",
  unreadable:
    "The server cannot read its file of sign-ins, so it is not known whether somebody is signed in. Check the permissions of the file at QUASIT_AUTH_PATH and its disk.",
  not_offered: "The server has no file to keep a sign-in in. Start it with QUASIT_AUTH_PATH to sign in here.",
};

/** Why the newest sign-in came to nothing. */
const ends = {
  expired: "The sign-in was not finished in time.",
  stopped: "The sign-in was stopped.",
  unavailable: "The provider refused the sign-in or could not be reached.",
  unstored: "The server could not store the sign-in. Check that it can write the file at QUASIT_AUTH_PATH.",
} as const;

const endText = (end: keyof typeof ends | "signed_in", isOwn: boolean) =>
  end === "signed_in" ? isOwn && "The sign-in is done." : ends[end];

interface Props {
  readonly provider: ModelProvider;
  readonly done: Done | undefined;
}

/** What to say of the newest sign-in or sign-out, `own` being the code of that sign-in if this page began it. */
function told({ state, attempt }: ModelProvider, own: SignInCode | undefined, done: Done | undefined) {
  if (attempt?.state === "under_way") {
    return own ? <CodeBox code={own} /> : elsewhereText(attempt.endsAt);
  }
  if (done === "signed_out" && state === "signed_out") {
    return "The sign-out is done.";
  }
  return attempt && endText(attempt.state, state === "signed_in" && own !== undefined);
}

const elsewhereText = (endsAt?: number) =>
  `A sign-in is under way${endsAt === undefined ? "" : " " + untilText(endsAt)}. Only the page that began it has its code.`;

type Work = typeof signIn;

/** What can be done with a provider. Whoever has the code of a sign-in that is under way needs no other. */
function actions({ name, state, attempt }: ModelProvider, hasCode: boolean, run: (work: Work) => void) {
  const isUnderWay = attempt?.state === "under_way";
  const again = state === "signed_in" ? "Sign in again" : "Sign in";
  const act = (work: Work) => () => {
    run(work);
  };
  return (
    <>
      {state !== "unreadable" && !(isUnderWay && hasCode) && (
        <ConsoleButton onClick={act(signIn)}>{isUnderWay ? "Begin anew" : again}</ConsoleButton>
      )}
      {isUnderWay && <ConsoleButton onClick={act(cancel)}>Cancel</ConsoleButton>}
      {state === "signed_in" && <SignOutButton name={name} onSignOut={act(signOut)} />}
    </>
  );
}

/** A provider: its name, how it stands, what can be done there and what came of the newest sign-in. */
export function ProviderRow({ provider, done }: Props) {
  const say = useSay();
  const [doing, setDoing] = useState<Work>();
  const { providerId, name, state, attempt } = provider;
  const own = typeof done === "object" && done.endsAt === attempt?.endsAt ? done : undefined;
  const status = useRef<HTMLDivElement>(null);
  const run = async (work: Work) => {
    // The button that was pressed goes, and its focus with it, while this line stays and will tell what came of it.
    status.current?.focus();
    setDoing(() => work);
    const refusal = await work(providerId);
    setDoing(undefined);
    if (refusal !== undefined) {
      say(`That did not work for ${name}: ${refusal}`, "info");
    }
  };
  return (
    <li className="flex flex-col gap-2.5 border-t border-hairline py-3 last:pb-0">
      <fieldset disabled={doing !== undefined} className="m-0 flex flex-wrap items-center gap-2.5 border-0 p-0">
        <strong>{name}</strong>
        {states[state]}
        <span className="flex-1" />
        {state !== "not_offered" && actions(provider, own !== undefined, work => void run(work))}
      </fieldset>
      {notes[state] !== undefined && <p>{notes[state]}</p>}
      <div ref={status} role="status" tabIndex={-1} className="empty:-mt-2.5">
        {doing === signIn ? `Asking ${name} for a code…` : told(provider, own, done)}
      </div>
    </li>
  );
}
