import { cn } from "../../components/ui/utils.js";
import { control, invalid } from "../../controls/form.js";
import { settings } from "../../saved/settings.js";
import type { LiveConnection } from "../entries.js";

import { DrawerField } from "./field.js";
import { type ConnectionForm, type FormErrors, type FormField, movedError, movedText } from "./form.js";
import { kindChoice } from "./kind-choice.js";
import { SecretField } from "./secret-field.js";

interface Props {
  readonly form: ConnectionForm;
  readonly onForm: (form: ConnectionForm) => void;
  readonly errors: FormErrors;
  /** The connection edited, whose name cannot change; none for a new one. */
  readonly opened: LiveConnection | undefined;
}

const disabledLook = "read-only:border-disabled-border read-only:bg-disabled read-only:text-disabled-foreground";

const secretLook = "disabled:border-disabled-border disabled:bg-disabled disabled:text-disabled-foreground";

/**
 * The drawer's fields: the kind, the name, the URL, the secret, never shown again, its header and whose it is. The
 * secret is asked for as soon as the URL leads where it was not sent before.
 */
export function ConnectionFields({ form, onForm, errors: refused, opened }: Props) {
  const moved = movedError(form, settings.useSnapshot().value?.connections ?? [], opened);
  const { secret: refusedSecret, ...others } = refused;
  const secret = moved ?? (refusedSecret === movedText ? undefined : refusedSecret);
  const errors: FormErrors = secret === undefined ? others : { ...others, secret };
  const typed = (name: FormField, look = "") => ({
    ...{ ...invalid(name, errors[name]), className: cn(control, look), autoComplete: "off", value: form[name] },
    onChange: (event: { target: { value: string } }) => {
      onForm({ ...form, [name]: event.target.value });
    },
  });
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
