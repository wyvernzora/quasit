import { cn } from "./components/ui/utils.js";
import type { ConnectionForm, FormErrors } from "./connection-form.js";
import type { SecretsAnswer } from "./connection-state.js";
import { DrawerField } from "./drawer-field.js";
import { control, invalid } from "./form-controls.js";
import { SecretField } from "./secret-field.js";

interface Props {
  readonly form: ConnectionForm;
  readonly onForm: (form: ConnectionForm) => void;
  readonly errors: FormErrors;
  /**
   * The connection edited, whose name cannot change, the secret its entry names and the other connections that name it
   * too; none for a new one.
   */
  readonly editing:
    { readonly name: string; readonly secret: string | undefined; readonly shared: readonly string[] } | undefined;
  readonly secrets: SecretsAnswer | undefined;
}

const disabledLook = "read-only:border-disabled-border read-only:bg-disabled read-only:text-disabled-foreground";

/** The drawer's fields: the kind, the name, the URL, the secret, which is never shown again, and its header. */
export function ConnectionFields({ form, onForm, errors, editing, secrets }: Props) {
  const change = (key: keyof ConnectionForm) => (event: { target: { value: string } }) => {
    onForm({ ...form, [key]: event.target.value });
  };
  return (
    <>
      <fieldset className="m-0 flex gap-4 border-0 p-0">
        <legend className="mb-1.5 px-0.5 font-semibold">Kind</legend>
        {(["mcp", "http"] as const).map(kind => (
          <label key={kind} className="flex items-center gap-1.5">
            <input
              type="radio"
              name="kind"
              checked={form.kind === kind}
              onChange={() => {
                onForm({ ...form, kind });
              }}
            />
            {kind === "mcp" ? "MCP" : "HTTP"}
          </label>
        ))}
      </fieldset>
      <DrawerField name="name" label="Name" help="Tools appear as name/tool." errors={errors}>
        <input
          {...invalid("name", errors.name)}
          className={cn(control, disabledLook)}
          readOnly={editing !== undefined}
          autoComplete="off"
          value={form.name}
          onChange={change("name")}
        />
      </DrawerField>
      <DrawerField
        name="url"
        label="URL"
        help={form.kind === "mcp" ? "The MCP server’s address." : "The base URL of the API."}
        errors={errors}
      >
        <input
          {...invalid("url", errors.url)}
          className={cn(control, "font-mono text-[12.5px]")}
          autoComplete="off"
          value={form.url}
          onChange={change("url")}
        />
      </DrawerField>
      <SecretField
        value={form.secret}
        onValue={secret => {
          onForm({ ...form, secret });
        }}
        errors={errors}
        named={editing?.secret}
        shared={editing?.shared ?? []}
        secrets={secrets}
      />
      <DrawerField name="header" label="Header" help="The request header that carries the secret." errors={errors}>
        <input
          {...invalid("header", errors.header)}
          className={control}
          autoComplete="off"
          value={form.header}
          onChange={change("header")}
        />
      </DrawerField>
    </>
  );
}
