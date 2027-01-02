import { useState } from "react";

import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { Chip } from "../../controls/chip.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { ReadFailure, Reading } from "../../controls/read-failure.js";
import { type LiveSettings, settings } from "../../saved/settings.js";

import { ProviderDrawer } from "./drawer.js";
import { type KeyedProvider, knownProviders } from "./entries.js";

/** The model providers with a key, each opening the drawer that changes it, and the button that adds one. */
export function KeyedProviders() {
  const { value: now, error } = settings.useSnapshot();
  const [drawer, setDrawer] = useState<{ readonly opened: KeyedProvider | undefined }>();
  const reading = { what: "The settings", onRetry: () => void settings.refresh() };
  if (!now) {
    return <Reading {...reading} error={error} />;
  }
  return (
    <>
      {error !== undefined && <ReadFailure {...reading} error={error} />}
      <KeyedRows
        now={now}
        onOpen={opened => {
          setDrawer({ opened });
        }}
      />
      <ConsoleButton
        className="self-start"
        onClick={() => {
          setDrawer({ opened: undefined });
        }}
      >
        <Icon name="plus" />
        Add provider
      </ConsoleButton>
      {drawer && (
        <ProviderDrawer
          opened={drawer.opened}
          onClose={() => {
            setDrawer(undefined);
          }}
        />
      )}
    </>
  );
}

interface RowsProps {
  readonly now: LiveSettings;
  readonly onOpen: (provider: KeyedProvider) => void;
}

const KeyedRows = ({ now: { providers, secrets }, onOpen }: RowsProps) =>
  providers.length > 0 && (
    <ul className="m-0 list-none p-0">
      {providers.map(provider => (
        <KeyedRow
          key={provider.providerId}
          provider={provider}
          hasKey={secrets.includes(provider.auth.secret)}
          onOpen={() => {
            onOpen(provider);
          }}
        />
      ))}
    </ul>
  );

interface RowProps {
  readonly provider: KeyedProvider;
  readonly hasKey: boolean;
  readonly onOpen: () => void;
}

/** A provider in one line: its ID, where it leads, whose key it is, and whether the key is missing. */
function KeyedRow({ provider: { providerId, address, auth }, hasKey, onOpen }: RowProps) {
  return (
    <li className="border-t border-hairline">
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-sm py-3 text-left hover:bg-secondary"
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 [overflow-wrap:anywhere]">
          <strong>{providerId}</strong>
          <Help>{address ?? knownProviders.get(providerId)}</Help>
          {!hasKey && (
            <Chip tone="warn" icon="broken">
              No key
            </Chip>
          )}
          <Help className={cn("sm:ml-auto", auth.account === null && "text-warn")}>
            {auth.account ?? "Account not known"}
          </Help>
        </span>
        <Icon name="edit" />
      </button>
    </li>
  );
}
