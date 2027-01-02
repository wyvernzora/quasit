import { useRef } from "react";

import { PageHeader } from "../controls/page-header.js";
import { Unsettled, AutomationSwitch } from "../automations/list/table.js";
import { CannotRunNote } from "../automations/live/cannot-run.js";
import type { LiveAutomation } from "../automations/live/entries.js";
import { HeldNote } from "../automations/live/held-note.js";
import { NextRun } from "../automations/live/next-run.js";
import { RunOnceButton } from "../automations/live/run-once.js";
import { StandingUnread } from "../automations/live/standing.js";
import { useSwitch } from "../automations/live/switch.js";

import { SourceChoice } from "./source-choice.js";

/** The breadcrumb of an automation's page: the automations, then `last`. */
export const automationCrumbs = (last: string) => [{ label: "Automations", href: "#automations" }, { label: last }];

/**
 * The top of an automation's page: its name, its switch, a button that runs it once now and when it runs next. Its
 * state goes under it, with why it cannot run, and where its source goes on if that has changed.
 */
export function AutomationHeader({ automation }: { readonly automation: LiveAutomation }) {
  const { question, toggle, askedId } = useSwitch();
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <PageHeader
        crumbs={automationCrumbs(automation.name)}
        title={automation.name}
        titleRef={heading}
        chips={<AutomationSwitch automation={automation} onSwitch={toggle} />}
        actions={<RunOnceButton automation={automation} />}
      >
        <NextRun automation={automation} />
      </PageHeader>
      <Unsettled automation={automation} isAsked={askedId !== undefined} />
      {question}
      <StandingUnread what="The state of the automation" />
      <HeldNote />
      <CannotRunNote automation={automation} />
      {automation.producer.kind === "poll" && <SourceChoice automation={automation} heading={heading} />}
    </>
  );
}
