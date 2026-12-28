import { Chip } from "../controls/chip.js";
import { cn } from "../components/ui/utils.js";
import { Icon } from "../controls/icon.js";
import type { IconName } from "../controls/icons.js";

import { type ConnectionState, type SecretsAnswer, secretState } from "./state.js";
import { type SecretPlace, secretText } from "./words.js";

const looks: Readonly<Record<ConnectionState["state"], { icon: IconName; word: string; tone: string }>> = {
  working: { icon: "ok", word: "Working", tone: "text-ok" },
  broken: { icon: "broken", word: "Broken", tone: "text-warn" },
  checking: { icon: "running", word: "Checking", tone: "text-run" },
  unknown: { icon: "info", word: "—", tone: "text-muted-foreground" },
};

/** A line under a cell's value, muted, or amber for what is wrong. */
export function Sub({ warn = false, children }: { readonly warn?: boolean | undefined; readonly children: string }) {
  return <span className={cn("block text-[12.5px]", warn ? "text-warn" : "text-muted-foreground")}>{children}</span>;
}

/** A connection's state as an icon and a word, with why it is broken beneath, so it is never told by colour alone. */
export function StateMark({ state }: { readonly state: ConnectionState }) {
  const look = looks[state.state];
  if (state.state === "unknown") {
    return <>—</>;
  }
  return (
    <>
      <span className={cn("inline-flex items-center gap-1.5 font-semibold", look.tone)}>
        <Icon name={look.icon} />
        {look.word}
      </span>
      {state.state === "broken" && <Sub>{state.reason}</Sub>}
    </>
  );
}

/** A connection's state as the chip beside its page's title. */
export function StateChip({ state }: { readonly state: ConnectionState }) {
  if (state.state === "unknown") {
    return null;
  }
  const tone = state.state === "working" ? "ok" : state.state === "broken" ? "warn" : "mute";
  return (
    <Chip tone={tone} icon={looks[state.state].icon}>
      {looks[state.state].word}
    </Chip>
  );
}

interface SecretProps {
  /** The name of the secret the connection sends, if it sends one. */
  readonly secret: string | undefined;
  readonly secrets: SecretsAnswer | undefined;
  readonly place: SecretPlace;
  /** What stands for a connection that sends no secret. */
  readonly none: string;
}

/** Whether the server holds the secret `secret`, in words, once the secrets are read. */
export function SecretStatus({ secret, secrets, place }: Omit<SecretProps, "none"> & { readonly secret: string }) {
  const words = secrets && secretText(secretState(secrets, secret), Date.now(), place);
  return words ? <Sub warn={words.warn}>{words.text}</Sub> : null;
}

/** The secret a connection names, in the monospace face, and whether the server holds it. */
export function SecretName({ secret, secrets, place, none }: SecretProps) {
  if (secret === undefined) {
    return <>{none}</>;
  }
  return (
    <>
      <span className={cn("font-mono text-[12.5px]", place === "details" && "font-semibold")}>{secret}</span>
      <SecretStatus secret={secret} secrets={secrets} place={place} />
    </>
  );
}
