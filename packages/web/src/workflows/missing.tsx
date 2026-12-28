import { Page, PageHeader } from "../controls/page-header.js";
import { Reading } from "../controls/read-failure.js";
import { folderHash } from "../routes/hashes.js";
import { TextLink } from "../controls/text-link.js";

/** The page of a workflow the settings do not hold, or not yet, while they are read or after they could not be. */
export function WorkflowMissing({ read, error }: { readonly read: boolean; readonly error: string | undefined }) {
  return (
    <Page label="Workflow">
      <PageHeader title={read ? "No such workflow" : "Workflow"} />
      {read ? (
        <p>The settings have no workflow with this ID.</p>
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
        <TextLink href={folderHash()}>Back to the workflows</TextLink>
      </p>
    </Page>
  );
}
