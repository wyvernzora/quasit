import type { LiveSettings } from "@quasit/api/internal";

import { Chip } from "../controls/chip.js";
import { cn } from "../components/ui/utils.js";
import { Icon } from "../controls/icon.js";
import type { IconName } from "../controls/icons.js";

import type { LiveConnection } from "./entries.js";
import type { ConnectionState } from "./state.js";

const looks: Readonly<Record<ConnectionState["state"], { icon: IconName; word: string; tone: string }>> = {
  working: { icon: "ok", word: "Working", tone: "text-ok" },
  broken: { icon: "broken", word: "Broken", tone: "text-warn" },
  unready: { icon: "info", word: "Not ready", tone: "text-muted-foreground" },
  checking: { icon: "running", word: "Checking", tone: "text-run" },
  unknown: { icon: "info", word: "—", tone: "text-muted-foreground" },
};

/** A line under a cell's value, muted, or amber for what is wrong. */
export function Sub({ warn = false, children }: { readonly warn?: boolean | undefined; readonly children: string }) {
  return <span className={cn("block text-[12.5px]", warn ? "text-warn" : "text-muted-foreground")}>{children}</span>;
}

/** A connection's state as an icon and a word, with why it does not work beneath, so it is never told by colour alone. */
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
      {"code" in state && <Sub>{state.reason}</Sub>}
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
  readonly connection: LiveConnection;
  /** What of the live settings tells how the server holds the secrets. */
  readonly now: Pick<LiveSettings, "secrets" | "installation">;
  /** What stands for a connection that sends no secret. */
  readonly none: string;
}

/** Whether the server has a value for the secret of a connection, in amber if it has none or cannot read it. */
export function SecretStatus({ connection: { connectionId, auth }, now }: Omit<SecretProps, "none">) {
  const { secrets, installation } = now;
  const isUnreadable = installation.unbuilt.some(
    one => one.connectionId === connectionId && one.code === "secret_unreadable",
  );
  const held = isUnreadable ? "Cannot be read" : "Set";
  const status = auth && secrets.includes(auth.secret) ? held : "Not set on the server";
  return <Sub warn={status !== "Set"}>{status}</Sub>;
}

/** The secret a connection names, in the monospace face, and whether the server holds it. */
export function SecretName({ connection, now, none }: SecretProps) {
  if (!connection.auth) {
    return <>{none}</>;
  }
  return (
    <>
      <span className="font-mono text-[12.5px]">{connection.auth.secret}</span>
      <SecretStatus connection={connection} now={now} />
    </>
  );
}
