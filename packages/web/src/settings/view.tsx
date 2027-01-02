import { Page, PageHeader } from "../controls/page-header.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure, Reading } from "../controls/read-failure.js";

import { ProviderRow } from "./provider-row.js";
import { providers, refresh } from "./providers.js";

function ProviderRows() {
  const { value, error, done } = providers.useSnapshot();
  const reading = { what: "The providers", onRetry: () => void refresh() };
  if (!value) {
    return <Reading {...reading} error={error} />;
  }
  return (
    <>
      {error !== undefined && <ReadFailure {...reading} error={error} />}
      <ul className="m-0 list-none p-0">
        {value.map(provider => (
          <ProviderRow key={provider.providerId} provider={provider} done={done[provider.providerId]} />
        ))}
      </ul>
    </>
  );
}

/** What belongs to the server and to none of its tasks. */
export function SettingsView() {
  return (
    <Page label="Settings">
      <PageHeader title="Settings" />
      <Panel className="max-w-[860px]">
        <div className="flex flex-col gap-0.5">
          <PanelTitle>Model providers</PanelTitle>
          <Help>Every task that asks a model uses the server’s one sign-in at its provider.</Help>
        </div>
        <ProviderRows />
      </Panel>
    </Page>
  );
}
