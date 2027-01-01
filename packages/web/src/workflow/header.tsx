import { PageHeader } from "../controls/page-header.js";
import { folderHash } from "../routes/hashes.js";
import { folderLabel } from "../workflows/folders.js";
import { Unsettled, WorkflowSwitch } from "../workflows/list/table.js";
import type { LiveWorkflow } from "../workflows/live/entries.js";
import { RunOnceButton } from "../workflows/live/run-once.js";
import { useSwitch } from "../workflows/live/switch.js";

/** The breadcrumb of a workflow's page: the workflows, then each part of its folder, or unsorted, then `last`. */
export function folderCrumbs(folder: string, last: string) {
  const parts = folder === "" ? [] : folder.split("/");
  return [
    { label: "Workflows", href: folderHash() },
    ...(folder === ""
      ? [{ label: folderLabel(folder), href: folderHash("") }]
      : parts.map((label, index) => ({ label, href: folderHash(parts.slice(0, index + 1).join("/")) }))),
    { label: last },
  ];
}

/** The top of a workflow's page: its name, its switch and a button that runs it once now. Its state goes under it. */
export function WorkflowHeader({ workflow }: { readonly workflow: LiveWorkflow }) {
  const { question, toggle, askedId } = useSwitch();
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Workflows", href: folderHash() }, { label: workflow.name }]}
        title={workflow.name}
        chips={<WorkflowSwitch workflow={workflow} onSwitch={toggle} />}
        actions={<RunOnceButton workflow={workflow} />}
      />
      <Unsettled workflow={workflow} isAsked={askedId !== undefined} />
      {question}
    </>
  );
}
