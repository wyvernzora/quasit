import { cn } from "./components/ui/utils.js";
import { SecretStatus, Sub } from "./connection-cells.js";
import { type FormErrors, secretInput } from "./connection-form.js";
import type { SecretsAnswer } from "./connection-state.js";
import { DrawerField } from "./drawer-field.js";
import { control, invalid } from "./form-controls.js";

interface Props {
  readonly value: string;
  readonly onValue: (value: string) => void;
  readonly errors: FormErrors;
  /** The secret the entry of the connection edited names, if any. */
  readonly named: string | undefined;
  /** The other connections whose entries name that secret too. */
  readonly shared: readonly string[];
  readonly secrets: SecretsAnswer | undefined;
}

/**
 * The secret's field: a password input that starts empty and is never filled from the server. While the server keeps
 * no secrets it is disabled with the server's words; for a connection whose entry names a secret, empty keeps it, and
 * under the field is whether the server holds it, and, the store off or not, the other connections a new value
 * applies to.
 */
export function SecretField({ value, onValue, errors, named, shared, secrets }: Props) {
  const { disabled, off, shared: note } = secretInput(secrets, shared);
  return (
    <DrawerField
      name="secret"
      label="Secret"
      help="Sent as the value of the header below, such as Bearer followed by a token. Stored on the server and never shown again."
      errors={errors}
      under={
        <>
          {off !== undefined ? (
            <span className="text-[12.5px] text-warn">{off}</span>
          ) : (
            named !== undefined && <SecretStatus secret={named} secrets={secrets} place="drawer" />
          )}
          {note !== undefined && <Sub>{note}</Sub>}
        </>
      }
    >
      <input
        {...invalid("secret", errors.secret)}
        type="password"
        className={cn(
          control,
          "disabled:border-disabled-border disabled:bg-disabled disabled:text-disabled-foreground",
        )}
        autoComplete="off"
        disabled={disabled}
        placeholder={named === undefined ? undefined : "Leave empty to keep the secret"}
        value={value}
        onChange={event => {
          onValue(event.target.value);
        }}
      />
    </DrawerField>
  );
}
