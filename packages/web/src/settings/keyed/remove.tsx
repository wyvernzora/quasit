import { useState } from "react";

import { sameJson } from "../../automation/config/conflict.js";
import { changeEntry, type EntryChanged } from "../../automations/change/entry.js";
import { faultsOf } from "../../automations/change/faults.js";
import { Question } from "../../automations/change/question.js";
import { useFormCommand } from "../../automations/change/use-form.js";
import { providerUser, sharersOf } from "../../connections/drawer/shared/secret.js";
import { useSay } from "../../controls/toast.js";
import { live } from "../../saved/members.js";
import { type LiveSettings, settings } from "../../saved/settings.js";

import { askersOf, type KeyedProvider, titleOf } from "./entries.js";

const storedIn = (now: LiveSettings | undefined, { providerId }: KeyedProvider) =>
  now?.providers.find(one => one.providerId === providerId);

/** Remove a provider as it was shown, and in the same request its key, unless something else sends that too. */
export const removeProvider = (shown: KeyedProvider, action = "remove-provider") =>
  changeEntry(action, now => {
    if (!sameJson(storedIn(now, shown), shown)) {
      return undefined;
    }
    const { providerId, auth } = shown;
    const isDeleted = now.secrets.includes(auth.secret) && sharersOf(now, providerUser(shown)).length === 0;
    const deletion = isDeleted ? [{ op: "deleteSecret" as const, name: auth.secret }] : [];
    return { intent: "restrict", changes: [{ op: "removeProvider", providerId }, ...deletion] };
  });

/** Why a provider that did not change was not removed. */
function unremovedText(settled: EntryChanged | undefined) {
  if (settled?.state === "refused") {
    const reasons = faultsOf(settled.error).map(({ text }) => text);
    return "It was not removed. " + reasons.join(" ");
  }
  return settled ? "It is not there any more." : "It is not known whether it was removed.";
}

const listed = new Intl.ListFormat("en-GB");

/**
 * Which published tasks name its models. Those of one that only the settings know fail without it, while the server can
 * have another key for one that it knows itself.
 */
export function askersText({ providerId, address }: KeyedProvider, { value, error }: ReturnType<typeof live.snapshot>) {
  if (!value) {
    return error === undefined ? "Reading which tasks use it…" : "The tasks could not be read, so some may use it.";
  }
  const names = askersOf(value.tasks, providerId);
  if (names.length === 0) {
    return "No published task uses it.";
  }
  return "Used by " + listed.format(names) + "." + (address === null ? "" : " Their runs will fail.");
}

interface Props {
  readonly provider: KeyedProvider;
  readonly onKeep: () => void;
  readonly onRemoved: () => void;
  /** It changed since it was shown, so it was not removed, and has to be looked at first. */
  readonly onChanged: (stored: KeyedProvider) => void;
}

/** The question before a provider is removed, which names the tasks that use it. */
export function RemoveConfirm({ provider, onKeep, onRemoved, onChanged }: Props) {
  const say = useSay();
  const tasks = live.useSnapshot();
  const [why, setWhy] = useState<string>();
  const name = titleOf(provider.providerId);
  const { action, mounted, send } = useFormCommand("remove-provider", provider.providerId);
  const remove = async () => {
    const settled = await send(() => removeProvider(provider, action));
    const stored = settled?.state === "conflict" && storedIn(settings.snapshot().value, provider);
    if (stored) {
      say(name + " changed on the server, so it was not removed. Look at it again first.", "info");
      onChanged(stored);
    } else if (settled?.state === "completed") {
      say("Removed " + name + ". Applied at once.");
      if (mounted.current) {
        onRemoved();
      }
    } else if (mounted.current) {
      setWhy(unremovedText(settled));
    } else {
      say("Provider " + name + ": " + unremovedText(settled), "info");
    }
  };
  return (
    <Question
      isRemoval
      title={"Remove " + name + "?"}
      text={why ?? askersText(provider, tasks)}
      yes="Remove provider"
      no="Keep it"
      what={name + " was removed"}
      onYes={() => void remove()}
      onNo={onKeep}
      action={action}
    />
  );
}
