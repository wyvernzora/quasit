import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  chooseCursor,
  type CursorChoiceCompleted,
  type CursorChoiceRequest,
  type SavedWorkflowState,
} from "@quasit/api/internal";

import { Icon } from "../controls/icon.js";
import { ReadFailure } from "../controls/read-failure.js";
import { useSay } from "../controls/toast.js";
import { workflowStates } from "../notifications/workflow-states.js";
import { commandOf, type Settled } from "../saved/command.js";
import { settings } from "../saved/settings.js";
import { faultsOf, reasonsOf } from "../workflows/change/faults.js";
import { NotKnown } from "../workflows/change/not-known.js";
import { Question } from "../workflows/change/question.js";
import { WaitingButton } from "../workflows/change/waiting-button.js";
import type { LiveWorkflow } from "../workflows/live/entries.js";

type Cursor = NonNullable<SavedWorkflowState["source"]>["cursor"];
type ChangedPart = NonNullable<Cursor["changed"]>[number];

/** Where a source goes on, and what the server told of it when that was asked. */
type SourceAnswer = Pick<CursorChoiceRequest, "choice" | "observed">;

const sourceAction = (workflowId: string) => "source/" + workflowId;

/** Send where the source of a workflow goes on, and read the states again, whatever came of it. */
export async function chooseSource(workflowId: string, answer: SourceAnswer) {
  const settled = await commandOf(sourceAction(workflowId)).begin(
    (request: CursorChoiceRequest, options) => chooseCursor(workflowId, request, options),
    // The question before it says what is attested by going on.
    ({ requestId }) => ({ requestId, ...answer, ...(answer.choice === "keep" && { attestedCompatible: true }) }),
  );
  return { settled, reading: workflowStates.readAnew() };
}

/** What the refusals say here for which the words of a change of the settings do not fit. */
const refusedTexts: Readonly<Record<string, string>> = {
  clear_required: "It reads from something else now, so it can only start anew.",
  too_large:
    "The accounts and addresses of the connections that it uses are too large to be sent back with the choice. " +
    "Change the source or these connections back, or to shorter ones.",
};

const staleText = (isRead: boolean) =>
  "Something changed meanwhile. The page " + (isRead ? "shows" : "may not show") + " how it is now.";

/** What a toast says came of it, or nothing where nobody knows. `isRead` is whether the states were read since. */
export function chosenText(
  { workflowId, name }: LiveWorkflow,
  choice: SourceAnswer["choice"],
  settled: Settled<CursorChoiceCompleted> | undefined,
  isRead: boolean,
) {
  if (settled?.state === "refused") {
    const code = faultsOf(settled.error)[0]?.code ?? "";
    const why = code === "stale" ? staleText(isRead) : (refusedTexts[code] ?? reasonsOf(settled.error, workflowId));
    return "The choice for the source of " + name + " was not applied. " + why;
  }
  const where = choice === "keep" ? " goes on where it was" : " starts anew";
  return settled && "The source of " + name + where + " with its next poll.";
}

const questionWords = {
  clear: {
    title: (name: string) => "Start the source of " + name + " anew?",
    text:
      "The next poll asks the source as if it were the first. What it gives then is up to the source, so items that " +
      "already ran can come again.",
    yes: "Start anew",
  },
  keep: {
    title: (name: string) => "Go on where the source of " + name + " was?",
    text:
      "This is only right if the source as it is now still understands where the one before it stopped. Go on only if " +
      "you know that it does.",
    yes: "Go on where it was",
  },
};

/** What may have been done where nobody knows what came of it. */
const doneText = (name: string) => "the choice for the source of " + name + " was applied";

type Heading = RefObject<HTMLElement | null>;

/** The question that is asked before it is said where a source goes on, which stays about what was seen by then. */
export function useSourceQuestion(workflow: LiveWorkflow, heading?: Heading) {
  const { workflowId, name } = workflow;
  const say = useSay();
  const [asked, setAsked] = useState<SourceAnswer>();
  const send = async (answer: SourceAnswer) => {
    const { settled, reading } = await chooseSource(workflowId, answer);
    setAsked(now => (now === answer ? undefined : now));
    const told = chosenText(workflow, answer.choice, settled, settled?.state === "refused" && (await reading));
    if (told !== undefined) {
      say(told, settled?.state === "completed" ? "now" : "info");
    }
  };
  useEffect(
    () => () => {
      // The note that the question came from can be gone by then, and with it what had the focus before.
      if (asked && document.activeElement === document.body) {
        heading?.current?.focus();
      }
    },
    [asked],
  );
  const { title, ...words } = questionWords[asked?.choice ?? "clear"];
  const question = asked && (
    <Question
      key={asked.choice}
      title={title(name)}
      {...words}
      no="Not now"
      action={sourceAction(workflowId)}
      what={doneText(name)}
      onYes={() => void send(asked)}
      onNo={() => {
        setAsked(undefined);
      }}
    />
  );
  return { question, ask: setAsked };
}

const partWords: Readonly<Record<ChangedPart, string>> = {
  workflowId: "the workflow",
  sourceId: "the task that is its source",
  account: "the accounts that it reads with",
  destination: "the services that it reads from",
  sourceClosureDigest: "the task or something that it calls",
  format: "how the server prepares its code",
  contract: "its output schema",
  settingsDigest: "the settings that the workflow gives it",
};

const listed = new Intl.ListFormat("en-GB");

const onlyAnewText = " It reads from something else now, where its old place means nothing, so it can only start anew.";

interface NoteProps {
  readonly workflow: LiveWorkflow;
  readonly heading: Heading | undefined;
  readonly cursor: Cursor;
  readonly onAsk: (answer: SourceAnswer) => void;
}

/** What gives the heading the focus as it goes while it holds the focus. */
function useHeadingAfter(heading: Heading | undefined) {
  const part = useRef<HTMLElement>(null);
  useLayoutEffect(
    () => () => {
      if (part.current?.contains(document.activeElement)) {
        heading?.current?.focus();
      }
    },
    [],
  );
  return part;
}

/** That a source changed, with the ways in which it can go on. */
function ChangedNote({ workflow: { workflowId, name }, heading, cursor, onAsk }: NoteProps) {
  const note = useHeadingAfter(heading);
  const { changed = [], requires, observed } = cursor;
  const isWaiting = commandOf(sourceAction(workflowId)).useSnapshot() !== "idle";
  const button = (choice: SourceAnswer["choice"], observed: SourceAnswer["observed"]) => (
    <WaitingButton
      isWaiting={isWaiting}
      onClick={() => {
        onAsk({ choice, observed });
      }}
    >
      {questionWords[choice].yes}
    </WaitingButton>
  );
  return (
    <section
      ref={note}
      aria-labelledby="source-changed"
      className="flex flex-col gap-2.5 rounded-lg border-[1.5px] border-warn-border bg-warn-fill px-4 py-3.5"
    >
      <h2 id="source-changed" className="flex items-center gap-1.5 text-[16px] font-bold text-warn">
        <Icon name="broken" />
        The source of {name} was changed
      </h2>
      <span>
        It is not asked until somebody chooses where it goes on. What changed:{" "}
        {listed.format(changed.map(part => partWords[part]))}.{requires !== "choice" && onlyAnewText}
      </span>
      {observed && (
        <div className="flex flex-wrap gap-2">
          {requires === "choice" && button("keep", observed)}
          {button("clear", observed)}
        </div>
      )}
    </section>
  );
}

interface Props {
  readonly workflow: LiveWorkflow;
  readonly heading?: Heading;
}

/** Where the source of a workflow that polls goes on, which its page asks once that source has changed. */
export function SourceChoice({ workflow, heading }: Props) {
  const { workflowId, name } = workflow;
  const { value, error } = workflowStates.useSnapshot();
  const isToldWhy = settings.useSnapshot().error !== undefined;
  const { question, ask } = useSourceQuestion(workflow, heading);
  const cursor = value?.workflows.find(one => one.workflowId === workflowId)?.source?.cursor;
  return (
    <>
      {error !== undefined && !isToldWhy && (
        <ReadFailure what="The state of its source" error={error} onRetry={workflowStates.refresh} />
      )}
      {cursor?.state === "changed" && (
        // With a key, so that it is another note where a choice goes that could hold the focus.
        <ChangedNote key={cursor.requires} {...{ workflow, heading, cursor }} onAsk={ask} />
      )}
      {question ?? <NotKnown action={sourceAction(workflowId)} what={doneText(name)} />}
    </>
  );
}
