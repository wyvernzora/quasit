import { type ComponentProps, type ReactNode, useId, useLayoutEffect, useRef } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { DialogButton } from "../../controls/dialog.js";
import { commandOf } from "../../saved/command.js";
import { NotKnown } from "../not-known.js";
import { RevertParts } from "../revert-confirm.js";

import { Lost } from "./lost.js";
import { type Asked, dropAction, type Question, takesTask } from "./question.js";
import { useQuestion } from "./use-question.js";
import { wordsOf } from "./words.js";

interface Props {
  readonly asked: Asked;
  /** Called once it is done and the dialog is gone, unless another address is open by then. */
  readonly onDone: (question: Question) => void;
}

type ButtonProps = Props & Pick<ComponentProps<typeof DialogButton>, "look" | "small" | "children">;

/** A button that drops or replaces something of the draft, which asks first. */
export const DropButton = ({ asked, onDone, ...button }: ButtonProps) => (
  <DialogButton {...button} dialog={close => <DropDialog {...{ asked, onDone, onClose: close }} />} />
);

/** What is asked before something of the draft goes, over the page, in which nothing can be typed meanwhile. */
function DropDialog({ asked, onDone, onClose }: Props & { readonly onClose: () => void }) {
  const { question, why, isBusy, confirm, retry } = useQuestion(asked, done => {
    onClose();
    onDone(done);
  });
  const id = useId();
  const command = commandOf(dropAction(asked));
  const isWaiting = command.useSnapshot() !== "idle";
  return (
    <AlertDialog titleId={id} onClose={onClose}>
      {why !== undefined && (
        <p role="alert" className="text-bad">
          {why}
        </p>
      )}
      {typeof question === "string" ? (
        <NoQuestion {...{ id, asked, onClose }} state={question} onRetry={retry} />
      ) : (
        <RevertParts
          id={id}
          {...partsOf(question)}
          isInert={isBusy || isWaiting}
          onConfirm={() => void confirm(question)}
          onCancel={onClose}
        >
          <QuestionDetails question={question} />
        </RevertParts>
      )}
      <NotKnown command={command} what="this was done" />
    </AlertDialog>
  );
}

function partsOf(question: Question) {
  const { label, ...words } = wordsOf(question);
  const isLost = question.typed.length > 0 || question.changes.some(({ after }) => after);
  return { words, label, look: isLost ? ("risk" as const) : ("draft" as const) };
}

interface AlertDialogProps {
  readonly titleId: string;
  /** Hears of Escape. */
  readonly onClose: () => void;
  readonly children: ReactNode;
}

function AlertDialog({ titleId, onClose, children }: AlertDialogProps) {
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    box.current?.showModal();
  }, []);
  return (
    <dialog
      ref={box}
      role="alertdialog"
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[560px] max-w-[calc(100vw-24px)] rounded-lg border bg-card px-3.5 py-3 text-foreground backdrop:bg-black/30"
    >
      <div className="flex min-w-0 flex-col gap-2.5 [overflow-wrap:anywhere]">{children}</div>
    </dialog>
  );
}

const noQuestion = {
  reading: "Reading the draft…",
  nothing: "There is nothing left to drop.",
  unread: "The draft or what is published could not be read.",
} as const;

function noQuestionText(state: keyof typeof noQuestion, { isDeletion, taken }: Asked) {
  if (state === "nothing" && taken) {
    return "The draft has this version already, or does not have the task any more.";
  }
  return state === "nothing" && isDeletion ? "The draft does not have the task any more." : noQuestion[state];
}

interface NoQuestionProps {
  readonly id: string;
  readonly asked: Asked;
  readonly state: keyof typeof noQuestion;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}

/** What stands in the question's place while there is none to ask. */
function NoQuestion({ id, asked, state, onRetry, onClose }: NoQuestionProps) {
  return (
    <>
      <strong id={id} role="status">
        {noQuestionText(state, asked)}
      </strong>
      <div className="flex gap-2">
        {state === "unread" && <ConsoleButton onClick={onRetry}>Try again</ConsoleButton>}
        <ConsoleButton autoFocus onClick={onClose}>
          Close
        </ConsoleButton>
      </div>
    </>
  );
}

/** What is lost, as far as the words before it do not say so. */
export function QuestionDetails({ question: { asked, changes, uses, typed } }: { readonly question: Question }) {
  const isAll = asked.taskId === undefined;
  const isWhole = takesTask(asked, changes[0]);
  const title = asked.taken ? "What is replaced:" : isWhole ? "What is lost" : "What is lost:";
  return (
    <>
      {uses.length > 0 && <span className="text-warn">{uses.join(" ")}</span>}
      {typed.length > 0 && (
        <span>
          What was typed{isAll && " in " + typed.map(({ session }) => session.task.name).join(", ")} and could not be
          saved is lost too.
        </span>
      )}
      <div className="flex max-h-[55vh] flex-col gap-2 overflow-auto">
        {changes.map(
          change =>
            (isAll || change.after) && (
              <Lost key={change.taskId} title={isAll ? change.name : title} {...{ change, isWhole }} />
            ),
        )}
      </div>
    </>
  );
}
