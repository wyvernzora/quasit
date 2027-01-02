import { useState } from "react";

import type { CheckFinding } from "@quasit/api/internal";

import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { ReadFailure, Reading } from "../../controls/read-failure.js";
import { TextLink } from "../../controls/text-link.js";
import { checkWhole, faultText, type Found, placeText } from "../../draft/findings.js";
import { tabHash } from "../../routes/hashes.js";
import type { TaskView } from "../view.js";

import { elsewhereText, problemsHeading } from "./problems.js";

interface Props {
  readonly view: TaskView;
  /** Shows a line of the code. */
  readonly onGo: (line: number) => void;
}

/**
 * The Problems strip under the code: what the check of the draft found of the task, each a link to its field, then how
 * many errors lie in other tasks; or that the check goes on, or that the last one was not of this task.
 */
export function ProblemsStrip({ view, onGo }: Props) {
  const { found, failures, isAsked } = view.faults;
  const onCheck = () => void checkWhole(view.session.task.taskId);
  return (
    <section
      aria-label="Problems"
      className="flex max-h-[132px] flex-none flex-col gap-0.5 overflow-auto border-t border-rule bg-muted px-3 pt-[7px] pb-2 *:flex-none"
    >
      {failures.map(failure => (
        <ReadFailure key={failure.error} what="The check" {...failure} />
      ))}
      {(found.state === "reading" || isAsked) && <Reading what="The check" error={undefined} onRetry={onCheck} />}
      {found.state === "unchecked" && !isAsked && (
        <p className="flex min-h-[30px] flex-wrap items-center gap-2 text-muted-foreground">
          The last check was not of this task as it is now.
          <ConsoleButton small onClick={onCheck}>
            Check
          </ConsoleButton>
        </p>
      )}
      {found.state === "found" && <FoundProblems {...{ found, view, onGo }} />}
    </section>
  );
}

function FoundProblems({ found, view, onGo }: Props & { readonly found: Extract<Found, { readonly state: "found" }> }) {
  const { findings, omittedFindings } = found.report;
  const count = findings.length + omittedFindings;
  const { taskId } = view.session.task;
  return (
    <>
      <h3 className="text-[13px] font-bold text-ink-2">{problemsHeading(count, 0)}</h3>
      {findings.map((finding, index) => (
        <ProblemRow key={String(index) + finding.message} {...{ finding, taskId, onGo }} />
      ))}
      {[...omittedText(omittedFindings), ...reasonsOf(found, view), ...elsewhereTexts(found.elsewhere)].map(text => (
        <p key={text} className="flex min-h-[30px] items-center gap-2 text-muted-foreground">
          <Icon name="info" />
          {text}
        </p>
      ))}
    </>
  );
}

const omittedText = (count: number) => (count > 0 ? [String(count) + " more are not shown."] : []);
const elsewhereTexts = (count: number) => (count > 0 ? [elsewhereText(count)] : []);

/** Why a task without a finding can still not be used, or was not checked whole. */
function reasonsOf({ report }: Extract<Found, { readonly state: "found" }>, { linked }: TaskView) {
  const blocking = report.blockedBy.map(taskId => linked.tasks.get(taskId)?.name ?? taskId);
  return [
    ...(blocking.length > 0 ? ["It cannot be used while these tasks it calls cannot: " + blocking.join(", ")] : []),
    ...(report.unresolved.length > 0
      ? ["Not asked for their tools: the connections of " + report.unresolved.map(({ alias }) => alias).join(", ")]
      : []),
    ...(report.verdict === "incomplete" ? ["Not all of it could be checked."] : []),
  ];
}

interface RowProps extends Pick<Props, "onGo"> {
  readonly finding: CheckFinding;
  readonly taskId: string;
}

/** So that two problems on one line are told apart. */
const columnText = ({ column }: CheckFinding) => (column === undefined ? "" : ", column " + String(column));

/** One problem by the first line of what the check says, and the lines after it once it is opened. */
function ProblemRow({ finding, ...linked }: RowProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [message = "", ...others] = finding.message.split("\n");
  const act = isOpen ? "Less" : "More";
  return (
    <div>
      <div className="flex min-h-[30px] items-start gap-2">
        <Icon name="failed" className="mt-[7px] text-bad" />
        <ProblemLink {...linked} finding={{ ...finding, message }} />
        {others.length > 0 && (
          <ConsoleButton
            small
            aria-expanded={isOpen}
            aria-label={act + " of " + placeText(finding) + columnText(finding)}
            onClick={() => {
              setIsOpen(!isOpen);
            }}
          >
            {act}
          </ConsoleButton>
        )}
      </div>
      {isOpen && (
        <p className="pl-6 font-mono text-[12.5px] [overflow-wrap:anywhere] whitespace-pre-wrap">{others.join("\n")}</p>
      )}
    </div>
  );
}

/** Where a problem is and what it is, as a link to its line of the code or to the overview's fields. */
function ProblemLink({ finding, taskId, onGo }: RowProps) {
  const { field, line = 1 } = finding;
  return (
    <TextLink
      href={tabHash(taskId, field === "source" ? "code" : "overview")}
      className="min-w-0 py-[5px] font-medium [overflow-wrap:anywhere] no-underline"
      onClick={() => {
        if (field === "source") {
          onGo(line);
        }
      }}
    >
      <strong>Error</strong> <span className="font-mono text-[12.5px]">{placeText(finding)}</span>{" "}
      <span className="whitespace-pre-wrap">{faultText(finding)}</span>
    </TextLink>
  );
}
