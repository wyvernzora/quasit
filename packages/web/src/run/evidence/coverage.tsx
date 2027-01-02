import { JsonBlock, Part } from "../../code/blocks.js";
import { Icon } from "../../controls/icon.js";
import type { IconName } from "../../controls/icons.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import type { Payload } from "../../trace/payload.js";

import { type Disclosed, RecordedText } from "./disclosed.js";

/** How the server found that a call of the test can be answered, or why it cannot. */
export type CallCoverage = "recorded" | "fixed" | "failed" | "missing" | "unanswered" | "conflicting";

export interface CoveredCall {
  readonly path: string;
  readonly name: string;
  readonly coverage: CallCoverage;
  /** JSON text as it was recorded. Parsing it would lose the order of its keys and the sign of a zero. */
  readonly input?: Disclosed<string>;
  /** One for a recorded or fixed answer, several where they conflict. */
  readonly answers?: readonly Payload[];
  /** The code of the recorded failure. */
  readonly error?: string;
}

export interface CaseCoverage {
  /** The server's, which does not follow from the calls by any rule of the page. */
  readonly verdict: "complete" | "incomplete";
  readonly calls: readonly CoveredCall[];
}

interface CoverageWords {
  readonly word: string;
  readonly help: string;
  readonly icon: IconName;
  readonly tone: string;
}

const words: Readonly<Record<CallCoverage, CoverageWords>> = {
  recorded: { word: "Recorded answer", help: "It answers this exact input only.", icon: "pinned", tone: "text-run" },
  fixed: { word: "Fixed mock", help: "A configured reply, not a recorded answer.", icon: "mocked", tone: "text-warn" },
  failed: {
    word: "Recorded failure",
    help: "It has no answer, and a success with the same input does not stand in for it.",
    icon: "failed",
    tone: "text-bad",
  },
  missing: { word: "Missing", help: "No recorded call has this input.", icon: "broken", tone: "text-bad" },
  unanswered: { word: "Unanswered", help: "The call has no recorded end.", icon: "broken", tone: "text-bad" },
  conflicting: {
    word: "Conflicting answers",
    help: "Recorded calls with this input were answered differently.",
    icon: "broken",
    tone: "text-bad",
  },
};

/** Which calls of a test have an answer, each on its own, under the server's verdict on all of them. */
export function CoveragePanel({ coverage: { verdict, calls } }: { readonly coverage: CaseCoverage }) {
  const isComplete = verdict === "complete";
  return (
    <Panel role="region" aria-label="Coverage">
      <PanelTitle>Coverage</PanelTitle>
      <span className={"flex items-center gap-1.5 font-semibold " + (isComplete ? "text-ok" : "text-bad")}>
        <Icon name={isComplete ? "ok" : "failed"} />
        {isComplete ? "Complete: the test can be answered." : "Incomplete: the test cannot be answered as it stands."}
      </span>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {calls.map((call, index) => (
          <li key={index}>
            <CoveredCallView call={call} />
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function CoveredCallView({ call }: { readonly call: CoveredCall }) {
  const { path, name, coverage, input, answers = [], error } = call;
  const { word, help, icon, tone } = words[coverage];
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[12.5px] font-semibold">{name}</span>
        <Help>{path}</Help>
        <span className={"inline-flex items-center gap-1.5 font-semibold " + tone}>
          <Icon name={icon} />
          {error === undefined ? word : `${word}: ${error}`}
        </span>
      </span>
      <Help>{help}</Help>
      {(input !== undefined || coverage !== "fixed") && (
        <Part title="Exact input">
          <RecordedText text={input} />
        </Part>
      )}
      {answers.map((answer, index) => (
        <Part key={index} title={coverage === "fixed" ? "Configured reply" : "Answer"}>
          <JsonBlock payload={answer} />
        </Part>
      ))}
    </div>
  );
}
