import { useRef } from "react";

import { PageHeader } from "../controls/page-header.js";
import { Unsettled, WorkflowSwitch } from "../workflows/list/table.js";
import { CannotRunNote } from "../workflows/live/cannot-run.js";
import type { LiveWorkflow } from "../workflows/live/entries.js";
import { HeldNote } from "../workflows/live/held-note.js";
import { NextRun } from "../workflows/live/next-run.js";
import { RunOnceButton } from "../workflows/live/run-once.js";
import { StandingUnread } from "../workflows/live/standing.js";
import { useSwitch } from "../workflows/live/switch.js";

import { SourceChoice } from "./source-choice.js";

/** The breadcrumb of a workflow's page: the workflows, then `last`. */
export const workflowCrumbs = (last: string) => [{ label: "Workflows", href: "#workflows" }, { label: last }];

/**
 * The top of a workflow's page: its name, its switch, a button that runs it once now and when it runs next. Its state
 * goes under it, with why it cannot run, and where its source goes on if that has changed.
 */
export function WorkflowHeader({ workflow }: { readonly workflow: LiveWorkflow }) {
  const { question, toggle, askedId } = useSwitch();
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <PageHeader
        crumbs={workflowCrumbs(workflow.name)}
        title={workflow.name}
        titleRef={heading}
        chips={<WorkflowSwitch workflow={workflow} onSwitch={toggle} />}
        actions={<RunOnceButton workflow={workflow} />}
      >
        <NextRun workflow={workflow} />
      </PageHeader>
      <Unsettled workflow={workflow} isAsked={askedId !== undefined} />
      {question}
      <StandingUnread what="The state of the workflow" />
      <HeldNote />
      <CannotRunNote workflow={workflow} />
      {workflow.producer.kind === "poll" && <SourceChoice workflow={workflow} heading={heading} />}
    </>
  );
}
