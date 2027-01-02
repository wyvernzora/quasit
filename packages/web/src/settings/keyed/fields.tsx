import {
  disabledLook,
  DrawerField,
  type FieldErrors,
  inputsOf,
  textInput,
} from "../../connections/drawer/shared/field.js";
import { secretUsers, withMoved } from "../../connections/drawer/shared/secret.js";
import { Sub } from "../../connections/cells.js";
import { settings } from "../../saved/settings.js";

import { type KeyedProvider, knownProviders } from "./entries.js";
import { isOwn, keyMovedError, ownProvider, type ProviderForm } from "./form.js";
import { ModelFields } from "./models.js";

interface Props {
  readonly form: ProviderForm;
  readonly onForm: (form: ProviderForm) => void;
  readonly errors: FieldErrors;
  /** The provider edited, which stays the one that it is; none for a new one. */
  readonly opened: KeyedProvider | undefined;
}

/**
 * The drawer's fields: which provider it is, the name, the address and the models of one's own, and the key, never shown
 * again, with whose it is. The key is asked for as soon as it would go elsewhere or be another account's.
 */
export function ProviderFields({ form, onForm, errors: refused, opened }: Props) {
  const now = settings.useSnapshot().value;
  const moved = keyMovedError(form, now ? secretUsers(now) : [], opened);
  const errors = withMoved(refused, moved);
  const shown = { form, onForm, errors, opened };
  const isHeld = opened && now?.secrets.includes(opened.auth.secret);
  return (
    <>
      {!opened && <WhichField {...shown} taken={now?.providers ?? []} />}
      {isOwn(form) && <PlaceFields {...shown} />}
      {form.which !== "" && <KeyFields {...shown} isHeld={isHeld} />}
      {isOwn(form) && (
        <ModelFields
          {...{ providerId: form.name, models: form.models, errors }}
          onModels={models => {
            onForm({ ...form, models });
          }}
        />
      )}
    </>
  );
}

const typedIn = (props: Props) => inputsOf<"name" | "url" | "secret" | "account", ProviderForm>(props);

/** What one's own provider is called, which stays once it is saved, and where it is. */
function PlaceFields(props: Props) {
  const { form, errors, opened } = props;
  const typed = typedIn(props);
  const isClear = URL.parse(form.url)?.protocol === "http:";
  return (
    <>
      <DrawerField
        name="name"
        label="Name"
        help="Begins its models’ names in tasks. Cannot be changed later."
        errors={errors}
      >
        <input {...typed("name", disabledLook)} readOnly={opened !== undefined} />
      </DrawerField>
      <DrawerField name="url" label="Address" help="Of an OpenAI-compatible API, often ending in /v1." errors={errors}>
        <input {...typed("url", "font-mono text-[12.5px]")} />
        {isClear && <Sub warn>With http: the key crosses the network in the clear.</Sub>}
      </DrawerField>
    </>
  );
}

interface KeyProps extends Props {
  /** Whether the server has a value of the key, once that is known of one that is there. */
  readonly isHeld: boolean | undefined;
}

function KeyFields({ isHeld, ...props }: KeyProps) {
  const typed = typedIn(props);
  const { errors } = props;
  return (
    <>
      <DrawerField name="secret" label="Key" errors={errors}>
        <input
          {...typed("secret")}
          type="password"
          placeholder={isHeld && errors.secret === undefined ? "Leave empty to keep the key" : undefined}
        />
        {isHeld === false && <Sub warn>No key</Sub>}
      </DrawerField>
      <DrawerField name="account" label="Account" help="Whose key it is." errors={errors}>
        <input {...typed("account")} />
      </DrawerField>
    </>
  );
}

type WhichProps = Props & { readonly taken: readonly KeyedProvider[] };

/**
 * One that the server knows and that has no key yet, or one of one's own. A key that was typed for another one goes. The
 * one that is chosen stays in the list though another window added it, else the browser would show another than is sent.
 */
function WhichField({ form, onForm, errors, taken }: WhichProps) {
  const offered = [...knownProviders].filter(
    ([id]) => id === form.which || !taken.some(({ providerId }) => providerId === id),
  );
  return (
    <DrawerField name="which" label="Provider" errors={errors}>
      <select
        {...textInput({ name: "which", value: form.which, error: errors.which })}
        onChange={event => {
          onForm({ ...form, which: event.target.value, secret: "" });
        }}
      >
        <option value="" disabled>
          Choose one
        </option>
        {offered.map(([id, title]) => (
          <option key={id} value={id}>
            {title}
          </option>
        ))}
        <option value={ownProvider}>Your own</option>
      </select>
    </DrawerField>
  );
}
