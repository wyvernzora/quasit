import { lazy, Suspense } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import { Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure, Reading } from "../controls/read-failure.js";

import { ProviderRow } from "./provider-row.js";
import { providers, refresh } from "./providers.js";

/** Loaded with the first look at the settings, as no other screen needs its form. */
const KeyedProviders = lazy(async () => ({ default: (await import("./keyed/list.js")).KeyedProviders }));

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
        <PanelTitle>Model providers</PanelTitle>
        <ProviderRows />
        <Suspense>
          <KeyedProviders />
        </Suspense>
      </Panel>
    </Page>
  );
}
