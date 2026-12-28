import { Chip } from "../controls/chip.js";
import { folderLabel, folderOf } from "../workflows/folders.js";
import { PageHeader } from "../controls/page-header.js";
import { folderHash } from "../routes/hashes.js";
import type { Problem, Workflow } from "../settings/document.js";
import { SwitchButton } from "../controls/switch-button.js";
import { RunOnceButton } from "../workflows/cells.js";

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

interface Props {
  readonly workflow: Workflow;
  /** What the server cannot run of it, when it is switched on. */
  readonly problem: Problem | undefined;
  /** A write is in flight, so the switch takes no other. */
  readonly busy: boolean;
  readonly onSwitch: () => void;
  readonly onRun: (workflow: Workflow) => void;
}

/**
 * The top of a workflow's page: its place under its folder, its name, its switch, a chip when the server cannot run
 * it, a button that runs it once now, and why it is broken.
 */
export function WorkflowHeader({ workflow, problem, busy, onSwitch, onRun }: Props) {
  const broken = workflow.enabled ? problem : undefined;
  return (
    <PageHeader
      crumbs={folderCrumbs(folderOf(workflow), workflow.name)}
      title={workflow.name}
      chips={
        <>
          <SwitchButton
            on={workflow.enabled}
            label={"Switch " + workflow.name + (workflow.enabled ? " off" : " on")}
            disabled={busy}
            onToggle={onSwitch}
          />
          {broken && (
            <Chip tone="warn" icon="broken">
              Broken
            </Chip>
          )}
        </>
      }
      actions={<RunOnceButton workflow={workflow} problem={broken} onRun={onRun} />}
      {...(broken && {
        sub: (
          <span className="text-warn">
            {/[.!?]$/.test(broken.message) ? broken.message : broken.message + "."} It is still switched on, and runs
            again once the problem is fixed.
          </span>
        ),
      })}
    />
  );
}
