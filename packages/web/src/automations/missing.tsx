import { Page, PageHeader } from "../controls/page-header.js";
import { Reading } from "../controls/read-failure.js";
import { TextLink } from "../controls/text-link.js";

/** The page of an automation the settings do not hold, or not yet, while they are read or after they could not be. */
export function AutomationMissing({ read, error }: { readonly read: boolean; readonly error: string | undefined }) {
  return (
    <Page label="Automation">
      <PageHeader title={read ? "No such automation" : "Automation"} />
      {read ? (
        <p>The settings have no automation with this ID.</p>
      ) : (
        <Reading
          what="The settings"
          error={error}
          onRetry={() => {
            location.reload();
          }}
        />
      )}
      <p>
        <TextLink href="#automations">Back to the automations</TextLink>
      </p>
    </Page>
  );
}
