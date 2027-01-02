import { ConsoleButton } from "../../controls/button.js";
import type { ConnectionState } from "../state.js";
import { brokenLines } from "../words.js";
import { Icon } from "../../controls/icon.js";

interface Props {
  readonly name: string;
  readonly state: ConnectionState;
  /** The secret the connection's entry names, if any. */
  readonly secret: string | undefined;
  /** The automations it affects, in words, if any. */
  readonly affects: string | undefined;
  /** A read is in flight, so Check again waits for it. */
  readonly busy: boolean;
  /** Open the drawer with the focus in the Secret field. */
  readonly onSetSecret: () => void;
  readonly onCheck: () => void;
}

/** A line with the secret's name in it set in the monospace face, as the design sets a name in a sentence. */
function WithName({ text, secret }: { readonly text: string; readonly secret: string | undefined }) {
  const nameStart = secret === undefined || secret === "" ? -1 : text.indexOf(secret);
  if (nameStart < 0 || secret === undefined) {
    return <span>{text}</span>;
  }
  return (
    <span>
      {text.slice(0, nameStart)}
      <span className="font-mono text-[12.5px] font-semibold">{secret}</span>
      {text.slice(nameStart + secret.length)}
    </span>
  );
}

/**
 * Why a connection is broken or not ready, on its page in amber as the design draws it: what is wrong, what it means, a button that
 * opens the drawer at the Secret field when setting the secret fixes it, the automations it affects, and Check again.
 */
export function ConnectionBroken({ name, state, secret, affects, busy, onSetSecret, onCheck }: Props) {
  const [title, line] = brokenLines(name, state, secret);
  const code = "code" in state ? state.code : undefined;
  return (
    <section
      aria-labelledby="connection-broken"
      className="flex flex-col gap-2.5 rounded-lg border-[1.5px] border-warn-border bg-warn-fill px-4 py-3.5"
    >
      <h2 id="connection-broken" className="flex items-center gap-1.5 text-[16px] font-bold text-warn">
        <Icon name="broken" />
        {title}
      </h2>
      {line !== "" && <WithName text={line} secret={secret} />}
      {["secret_missing", "secret_unreadable", "unknown_account", "refused"].includes(code ?? "") && (
        <ConsoleButton className="self-start" onClick={onSetSecret}>
          Set the secret
        </ConsoleButton>
      )}
      {affects !== undefined && (
        <span>
          <strong>Affects:</strong> {affects}. Broken automations stay switched on and run again once this is fixed.
        </span>
      )}
      <ConsoleButton className="self-start" disabled={busy} onClick={onCheck}>
        Check again
      </ConsoleButton>
    </section>
  );
}
