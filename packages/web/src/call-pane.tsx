import type { ReactNode } from "react";

import { type Answer, answerOf } from "./answers.js";
import type { RunSummary } from "./api.js";
import { Status } from "./call-row.js";
import { noConversation } from "./conversation-note.js";
import { ConversationView } from "./conversation-view.js";
import { DetailSection } from "./detail-section.js";
import { FailureView } from "./failure-view.js";
import { inputState, outputState } from "./payload-state.js";
import { PayloadView } from "./payload-view.js";
import type { Call } from "./trace.js";
import { UsageView } from "./usage-view.js";

/** Which sections of the call pane are open, by name. */
export type OpenSections = Readonly<Record<string, boolean>>;

/** The first two sections, the input and the output or failure, start open. */
export const firstOpen: OpenSections = { input: true, output: true };

interface Props {
  readonly run: RunSummary;
  /** The end of the run's trace may be missing. */
  readonly incompleteTail: boolean;
  readonly call: Call;
  readonly open: OpenSections;
  readonly setOpen: (open: OpenSections) => void;
  readonly onSelect: (id: string) => void;
  readonly onAnswer: (target: string, answer: Answer) => void;
  /** The code the call ran, beside the sections on a wide pane and below them on a narrow one. */
  readonly source: ReactNode;
}

/**
 * The selected call: what it got and gave or how it failed, its conversation, what it cost, and beside them the code
 * it ran. All of it is text.
 */
export function CallPane({ run, incompleteTail, call, open, setOpen, onSelect, onAnswer, source }: Props) {
  const answer = answerOf(call);
  const failed = call.status === "failed" || call.status === "cancelled";
  const note = noConversation(call, run.test === true);
  const section = (name: string) => ({
    open: open[name] === true,
    onToggle: (now: boolean) => {
      setOpen({ ...open, [name]: now });
    },
  });
  return (
    <div className="call-pane" key={call.id}>
      <h3>
        {call.name} <span className="driver">{call.driver}</span> <Status status={call.status} />
      </h3>
      {answer && (
        <p className="actions">
          <button
            onClick={() => {
              onAnswer(call.name, answer);
            }}
          >
            Use as answer
          </button>
        </p>
      )}
      <div className="call-columns">
        <div className="trace-side">
          <DetailSection title="Input" {...section("input")}>
            <PayloadView state={inputState(call)} />
          </DetailSection>
          <DetailSection title={failed ? "Failure" : "Output"} {...section("output")}>
            {failed ? <FailureView call={call} onSelect={onSelect} /> : <PayloadView state={outputState(call)} />}
          </DetailSection>
          {call.driver === "inference" && (
            <DetailSection title="Conversation" {...section("conversation")}>
              {note ? <p className="state absent">{note}</p> : <ConversationView messages={call.messages} />}
            </DetailSection>
          )}
          <DetailSection title="Usage and timing" {...section("usage")}>
            <UsageView call={call} incompleteTail={incompleteTail} />
          </DetailSection>
        </div>
        <div className="code-side">{source}</div>
      </div>
    </div>
  );
}
