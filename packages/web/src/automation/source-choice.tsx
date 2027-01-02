import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  chooseCursor,
  type CursorChoiceCompleted,
  type CursorChoiceRequest,
  type SavedAutomationState,
} from "@quasit/api/internal";

import { Icon } from "../controls/icon.js";
import { useSay } from "../controls/toast.js";
import { automationStates } from "../notifications/automation-states.js";
import { commandOf, type Settled } from "../saved/command.js";
import { faultsOf, reasonsOf } from "../automations/change/faults.js";
import { NotKnown } from "../automations/change/not-known.js";
import { Question } from "../automations/change/question.js";
import { WaitingButton } from "../automations/change/waiting-button.js";
import type { LiveAutomation } from "../automations/live/entries.js";

type Cursor = NonNullable<SavedAutomationState["source"]>["cursor"];
type ChangedPart = NonNullable<Cursor["changed"]>[number];

/** Where a source goes on, and what the server told of it when that was asked. */
type SourceAnswer = Pick<CursorChoiceRequest, "choice" | "observed">;

const sourceAction = (automationId: string) => "source/" + automationId;

/** Send where the source of an automation goes on, and read the states again, whatever came of it. */
export async function chooseSource(automationId: string, answer: SourceAnswer) {
  const settled = await commandOf(sourceAction(automationId)).begin(
    (request: CursorChoiceRequest, options) => chooseCursor(automationId, request, options),
    // The question before it says what is attested by going on.
    ({ requestId }) => ({ requestId, ...answer, ...(answer.choice === "keep" && { attestedCompatible: true }) }),
  );
  return { settled, reading: automationStates.readAnew() };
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
  { automationId, name }: LiveAutomation,
  choice: SourceAnswer["choice"],
  settled: Settled<CursorChoiceCompleted> | undefined,
  isRead: boolean,
) {
  if (settled?.state === "refused") {
    const code = faultsOf(settled.error)[0]?.code ?? "";
    const why = code === "stale" ? staleText(isRead) : (refusedTexts[code] ?? reasonsOf(settled.error, automationId));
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
export function useSourceQuestion(automation: LiveAutomation, heading?: Heading) {
  const { automationId, name } = automation;
  const say = useSay();
  const [asked, setAsked] = useState<SourceAnswer>();
  const send = async (answer: SourceAnswer) => {
    const { settled, reading } = await chooseSource(automationId, answer);
    setAsked(now => (now === answer ? undefined : now));
    const told = chosenText(automation, answer.choice, settled, settled?.state === "refused" && (await reading));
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
      action={sourceAction(automationId)}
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
  automationId: "the automation",
  sourceId: "the task that is its source",
  account: "the accounts that it reads with",
  destination: "the services that it reads from",
  sourceClosureDigest: "the task or something that it calls",
  format: "how the server prepares its code",
  contract: "its output schema",
  settingsDigest: "the settings that the automation gives it",
};

const listed = new Intl.ListFormat("en-GB");

const onlyAnewText = " It reads from something else now, where its old place means nothing, so it can only start anew.";

interface NoteProps {
  readonly automation: LiveAutomation;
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
function ChangedNote({ automation: { automationId, name }, heading, cursor, onAsk }: NoteProps) {
  const note = useHeadingAfter(heading);
  const { changed = [], requires, observed } = cursor;
  const isWaiting = commandOf(sourceAction(automationId)).useSnapshot() !== "idle";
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
  readonly automation: LiveAutomation;
  readonly heading?: Heading;
}

/** Where the source of an automation that polls goes on, which its page asks once that source has changed. */
export function SourceChoice({ automation, heading }: Props) {
  const { automationId, name } = automation;
  const { value } = automationStates.useSnapshot();
  const { question, ask } = useSourceQuestion(automation, heading);
  const cursor = value?.automations.find(one => one.automationId === automationId)?.source?.cursor;
  return (
    <>
      {cursor?.state === "changed" && (
        // With a key, so that it is another note where a choice goes that could hold the focus.
        <ChangedNote key={cursor.requires} {...{ automation, heading, cursor }} onAsk={ask} />
      )}
      {question ?? <NotKnown action={sourceAction(automationId)} what={doneText(name)} />}
    </>
  );
}
