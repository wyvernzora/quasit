import { useState } from "react";

import { describe, get, type RunSummary } from "../api/client.js";
import { named } from "../api/paths.js";
import { jsonText } from "../format/json-text.js";
import type { Call, Message, Payload } from "../trace/call-tree.js";

import { type Answer, answerOf } from "./answers.js";

interface Props {
  readonly run: RunSummary;
  readonly call: Call;
  readonly onAnswer: (target: string, answer: Answer) => void;
}

interface Source {
  readonly files: readonly { name: string; text: string }[];
}

/** A payload as text, bounded and with what the capture policy hid marked. */
const shown = (payload: Payload | undefined) =>
  payload === undefined
    ? "(not recorded)"
    : payload.redacted
      ? "(redacted)"
      : jsonText(payload.value, payload.redactedPaths);

/** One message of a conversation as text: what it says, or its parts as JSON. */
function MessageText({ message }: { message: Message }) {
  const { role, text, ...rest } = message;
  return (
    <div className={"message " + role}>
      <strong>{role}</strong>
      <pre>{typeof text === "string" ? text : jsonText(rest)}</pre>
    </div>
  );
}

/** A call's input, its output or failure, its conversation, and what can be done with it. Everything is shown as text. */
export function CallDetail({ run, call, onAnswer }: Props) {
  const { opened, loadSource } = useCallSource(run, call);
  const answer = answerOf(call);
  // A run's source is the source of its commit, which a run under an overlay did not execute.
  const sourced = call.task && run.commit !== undefined && run.overlayDigest === undefined;
  return (
    <div className="call-detail">
      <h3>{call.name}</h3>
      <p className="actions">
        {answer && (
          <button
            onClick={() => {
              onAnswer(call.name, answer);
            }}
          >
            Use as answer
          </button>
        )}
        {sourced && <button onClick={loadSource}>Source at {run.commit.slice(0, 12)}</button>}
      </p>
      {opened?.error && <p className="error">{opened.error}</p>}
      {opened?.text?.files.map(file => (
        <div key={file.name}>
          <h4>{file.name}</h4>
          <pre className="source">{file.text}</pre>
        </div>
      ))}
      {callFacts(call)}
    </div>
  );
}

/** The source of the call's task at its run's commit, once asked for, and how to ask for it. */
function useCallSource(run: RunSummary, call: Call) {
  const [source, setSource] = useState<{ id: string; text?: Source; error?: string }>();
  const loadSource = () => {
    get<Source>(named("/runs/" + encodeURIComponent(run.runId) + "/source/", call.name)).then(
      text => {
        setSource({ id: call.id, text });
      },
      (error: unknown) => {
        setSource({ id: call.id, error: describe(error) });
      },
    );
  };
  const opened = source?.id === call.id ? source : undefined;
  return { opened, loadSource };
}

/** The call's input, its output or failure, its retries and its conversation. */
function callFacts(call: Call) {
  return (
    <>
      <h4>Input</h4>
      <pre>{shown(call.input)}</pre>
      {call.output && <h4>Output</h4>}
      {call.output && <pre>{shown(call.output)}</pre>}
      {call.error && <p className="error">Failed with {call.error}</p>}
      {call.errorText && <pre className="error">{call.errorText}</pre>}
      {call.retries.length > 0 && <h4>Retries</h4>}
      {call.retries.map((reason, index) => (
        <p key={index}>{reason}</p>
      ))}
      {call.messages.length > 0 && <h4>Conversation</h4>}
      {call.messages.map((message, index) => (
        <MessageText key={index} message={message} />
      ))}
    </>
  );
}
