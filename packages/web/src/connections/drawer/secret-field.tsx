import type { ReactNode } from "react";

import { settings } from "../../saved/settings.js";
import { SecretStatus, Sub } from "../cells.js";
import { type LiveConnection, secretSharers } from "../entries.js";
import { sharedText } from "../words.js";

import { DrawerField } from "./field.js";
import type { FormErrors } from "./form.js";

interface Props {
  readonly errors: FormErrors;
  /** The connection edited, if it is not a new one. */
  readonly opened: LiveConnection | undefined;
  /** The password input, which starts empty and is never filled from the server. */
  readonly children: ReactNode;
}

/**
 * The secret's field. For a connection that sends a secret, empty keeps it, and under the field is whether the server
 * holds it, and the other connections that a new value applies to.
 */
export function SecretField({ errors, opened, children }: Props) {
  const now = settings.useSnapshot().value;
  const shared = now && opened?.auth ? secretSharers(now.connections, opened.auth.secret, opened.connectionId) : [];
  return (
    <DrawerField
      name="secret"
      label="Secret"
      help="Sent as the value of the header below, such as Bearer followed by a token. Stored on the server and never shown again."
      errors={errors}
      under={
        <>
          {now && opened?.auth && <SecretStatus connection={opened} now={now} />}
          {shared.length > 0 && <Sub>{sharedText(shared)}</Sub>}
        </>
      }
    >
      {children}
    </DrawerField>
  );
}
