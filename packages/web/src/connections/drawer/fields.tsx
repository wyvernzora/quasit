import { settings } from "../../saved/settings.js";
import type { LiveConnection } from "../entries.js";

import { type ConnectionForm, type FormField, secretMovedError } from "./form.js";
import { kindChoice } from "./kind-choice.js";
import { SecretField } from "./secret-field.js";
import { disabledLook, DrawerField, type FieldErrors, inputsOf } from "./shared/field.js";
import { secretUsers, withMoved } from "./shared/secret.js";

interface Props {
  readonly form: ConnectionForm;
  readonly onForm: (form: ConnectionForm) => void;
  readonly errors: FieldErrors;
  /** The connection edited, whose name cannot change; none for a new one. */
  readonly opened: LiveConnection | undefined;
}

const secretLook = "disabled:border-disabled-border disabled:bg-disabled disabled:text-disabled-foreground";

/**
 * The drawer's fields: the kind, the name, the URL, the secret, never shown again, its header and whose it is. The
 * secret is asked for as soon as the URL leads where it was not sent before, or the account is another.
 */
export function ConnectionFields({ form, onForm, errors: refused, opened }: Props) {
  const now = settings.useSnapshot().value;
  const moved = secretMovedError(form, now ? secretUsers(now) : [], opened);
  const errors = withMoved(refused, moved);
  const typed = inputsOf<FormField, ConnectionForm>({ form, errors, onForm });
  const urlHelp = form.kind === "mcp" ? "The MCP server’s address." : "The base URL of the API.";
  const accountHelp = "Whose account the secret is of, such as an address. To change it, type the secret again.";
  return (
    <>
      {kindChoice(form, onForm)}
      <DrawerField name="name" label="Name" help="Tools appear as name/tool." errors={errors}>
        <input {...typed("name", disabledLook)} readOnly={opened !== undefined} />
      </DrawerField>
      <DrawerField name="url" label="URL" help={urlHelp} errors={errors}>
        <input {...typed("url", "font-mono text-[12.5px]")} />
      </DrawerField>
      <SecretField errors={errors} opened={opened}>
        <input
          {...typed("secret", secretLook)}
          type="password"
          placeholder={opened?.auth && moved === undefined ? "Leave empty to keep the secret" : undefined}
        />
      </SecretField>
      <DrawerField name="header" label="Header" help="The request header that carries the secret." errors={errors}>
        <input {...typed("header")} />
      </DrawerField>
      <DrawerField name="account" label="Account" help={accountHelp} errors={errors}>
        <input {...typed("account")} />
      </DrawerField>
    </>
  );
}
