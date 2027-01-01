import type { ConversationMessage } from "@quasit/api";

import { jsonText } from "../format/json-text.js";

import { conversation, type Entry, type Part } from "./conversation.js";

const verdicts = {
  rejected: "✗ rejected submission",
  accepted: "✓ accepted answer",
  unanswered: "submission without a reply",
};

/** What the model was told of a call. Nothing for the accepted answer, after which it is told nothing. */
function ReplyView({ part: { reply, verdict } }: { part: Extract<Part, { kind: "call" }> }) {
  if (!reply) {
    return verdict !== "accepted" && <p className="text-[12.5px] text-muted-foreground">No reply recorded</p>;
  }
  return (
    <div className={reply.isError ? "reply error-reply" : "reply"}>
      <strong>{verdict === "rejected" ? "Feedback to the model" : reply.isError ? "Error" : "Result"}</strong>
      <pre>{reply.text}</pre>
    </div>
  );
}

/** One part of a model's reply: its text, or a tool call paired with the reply it got. */
function PartView({ part }: { part: Part }) {
  if (part.kind === "text") {
    return <pre className="said">{part.text}</pre>;
  }
  const label = part.verdict ? verdicts[part.verdict] : "tool call";
  return (
    <div className={"tool-call " + (part.verdict ?? "")}>
      <p>
        <strong>{label}</strong> {part.correction && <span className="mark">correction</span>}{" "}
        <span className="code-name">{part.name}</span> {part.malformed && <span className="mark">malformed</span>}
      </p>
      <pre>{jsonText(part.arguments)}</pre>
      <ReplyView part={part} />
    </div>
  );
}

function EntryView({ entry }: { entry: Entry }) {
  if (entry.kind === "prompt") {
    return (
      <div className={"message " + entry.role}>
        <strong>{entry.role}</strong>{" "}
        {entry.again && <span className="mark">sent again: the model did not submit</span>}
        <pre>{entry.text}</pre>
      </div>
    );
  }
  if (entry.kind === "other") {
    return (
      <div className="message">
        <strong>{entry.message.role}</strong>
        <pre>{jsonText(entry.message)}</pre>
      </div>
    );
  }
  return (
    <div className="message assistant">
      <strong>assistant</strong> <span className="driver">{entry.stopReason}</span>
      {entry.parts.map((part, index) => (
        <PartView key={index} part={part} />
      ))}
    </div>
  );
}

interface Props {
  readonly messages: readonly ConversationMessage[];
  /** Whether the call succeeded, so that its last submission was accepted. */
  readonly isAnswered: boolean;
}

/** An inference call's conversation in order, each tool call with its reply, each submission with its fate. */
export function ConversationView({ messages, isAnswered }: Props) {
  return (
    <ol className="conversation">
      {conversation(messages, isAnswered).map((entry, index) => (
        <li key={index}>
          <EntryView entry={entry} />
        </li>
      ))}
    </ol>
  );
}
