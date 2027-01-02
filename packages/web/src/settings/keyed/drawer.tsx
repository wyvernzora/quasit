import { useState } from "react";

import { EntryDrawer } from "../../connections/drawer/shared/frame.js";
import { useEntrySave } from "../../connections/drawer/shared/use-save.js";
import type { FieldWords } from "../../automations/change/conflict-note.js";
import { SaveTold } from "../../automations/change/save-told.js";
import { ConsoleButton } from "../../controls/button.js";

import { type KeyedProvider, titleOf } from "./entries.js";
import { ProviderFields } from "./fields.js";
import { madeOf, nameOf } from "./form.js";
import { RemoveConfirm } from "./remove.js";
import { providerEntry } from "./save.js";

const modelWords = ({ id, contextTokens, outputTokens, reasoning }: KeyedProvider["models"][number]) =>
  [id, contextTokens, outputTokens, ...(reasoning ? ["reasoning"] : [])].join(", ");

/** The fields of a provider in words. Of its key that is the name, as nobody tells the value. */
const wordsOf = ({ address, auth, models }: KeyedProvider): FieldWords => [
  ["Address", address ?? ""],
  ["Key", auth.secret],
  ["Account", auth.account ?? ""],
  ["Models", models.map(modelWords).join("; ")],
];

interface Props {
  /** The provider edited, as it was when the drawer was opened; none to add one. */
  readonly opened: KeyedProvider | undefined;
  readonly onClose: () => void;
}

/** The drawer that adds, changes or removes a model provider with a key. */
export function ProviderDrawer({ opened: first, onClose }: Props) {
  const saving = useEntrySave(providerEntry, first, onClose);
  const { form, setForm, end, opened, action, load } = saving;
  return (
    <EntryDrawer
      title={first ? "Edit " + titleOf(first.providerId) : "Add provider"}
      more={opened && <Removal key={JSON.stringify(opened)} provider={opened} onRemoved={onClose} onChanged={load} />}
      told={
        <SaveTold
          {...{ end, action, wordsOf, name: nameOf(form), typed: wordsOf(madeOf(form, opened)) }}
          onLoad={load}
        />
      }
      {...{ saving, onClose }}
    >
      <ProviderFields form={form} onForm={setForm} errors={end.errors} opened={opened} />
    </EntryDrawer>
  );
}

interface RemovalProps {
  readonly provider: KeyedProvider;
  readonly onRemoved: () => void;
  /** Hears of it as it is now, where that is not what the drawer shows. */
  readonly onChanged: (stored: KeyedProvider) => void;
}

/** Remove, which asks first. */
function Removal({ provider, onRemoved, onChanged }: RemovalProps) {
  const [isAsked, setIsAsked] = useState(false);
  return (
    <>
      <span className="flex-1" />
      <ConsoleButton
        look="danger"
        onClick={() => {
          setIsAsked(true);
        }}
      >
        Remove
      </ConsoleButton>
      {isAsked && (
        <div className="w-full">
          <RemoveConfirm
            {...{ provider, onRemoved, onChanged }}
            onKeep={() => {
              setIsAsked(false);
            }}
          />
        </div>
      )}
    </>
  );
}
