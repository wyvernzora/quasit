import { useEffect, useRef } from "react";

import { cn } from "../../components/ui/utils.js";
import { errorId, fieldId } from "../../controls/field-id.js";
import { control, FieldError, invalid } from "../../controls/form.js";
import type { SavedCase } from "../../cases/list.js";
import { useSay } from "../../controls/toast.js";

import { caseOf, sourceSelect } from "./source-options.js";
import { chooseTyped, openedText, openFromCase, openFromRun, settled, type TestSource } from "./source.js";

interface Props {
  readonly task: string;
  readonly source: TestSource | undefined;
  /** The task's saved cases, which the select offers. */
  readonly cases: readonly SavedCase[];
  readonly input: string;
  readonly error: string | undefined;
  readonly setInput: (input: string) => void;
  /** Called when choosing Typed drops a run or a case not yet taken, whose pins then have nothing to send. */
  readonly unpin: () => void;
  readonly shown: boolean;
}

/**
 * The test's input as the design draws it: a select of where it comes from, **Typed**, while the panel has a source
 * run **From run**, which takes that run's input and answers again as opening the panel from the run does, and **From
 * case** for each saved case, which takes the case's and keeps the results; Typed before they were taken drops the
 * source; and the JSON text, which takes the focus when the panel is opened from either. Typing leaves a run chosen,
 * and turns a case back to Typed.
 */
export function TestInput({ task, source, cases, input, error, setInput, unpin, shown }: Props) {
  const say = useSay();
  const text = useFocusOnOpen(task, shown && source?.focus === true);
  const { choose, onTyped } = sourceChoice({ task, source, cases, unpin }, say);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId("test-source")} className="font-semibold">
        Input
      </label>
      {inputSelect(sourceSelect(source, cases), choose)}
      <textarea
        ref={text}
        {...invalid("test-input", error)}
        aria-label="Test input as JSON"
        rows={Math.min(14, input.split("\n").length + 1)}
        spellCheck={false}
        className={cn(control, "resize-y p-2 font-mono text-[12px] leading-[18px] whitespace-pre")}
        value={input}
        onChange={event => {
          if (source?.choice === "case") {
            onTyped();
          }
          setInput(event.target.value);
        }}
      />
      {error !== undefined && <FieldError id={errorId("test-input")}>{error}</FieldError>}
    </div>
  );
}

/** The text's ref, which takes the focus once `focus` is set, as opening the panel asks. */
function useFocusOnOpen(task: string, focus: boolean) {
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focus) {
      return;
    }
    text.current?.focus();
    settled(task, "focus");
  }, [focus]);
  return text;
}

/** What choosing an option of the select does, and what choosing Typed or typing over a case does. */
function sourceChoice(
  { task, source, cases, unpin }: Pick<Props, "task" | "source" | "cases" | "unpin">,
  say: ReturnType<typeof useSay>,
) {
  const onTyped = () => {
    if (chooseTyped(task)) {
      unpin();
    }
  };
  const choose = (option: string) => {
    const opened = caseOf(option, cases);
    if (opened) {
      openFromCase(task, opened);
    } else if (option === "run" && source?.runId !== undefined) {
      openFromRun(task, source.runId);
      say(openedText(source.runId), "info");
    } else {
      onTyped();
    }
  };
  return { choose, onTyped };
}

const inputSelect = ({ options, value }: ReturnType<typeof sourceSelect>, choose: (option: string) => void) => (
  <select
    id={fieldId("test-source")}
    className={control}
    value={value}
    onChange={event => {
      choose(event.target.value);
    }}
  >
    {options.map(option => (
      <option key={option.value} value={option.value}>
        {option.label}
      </option>
    ))}
  </select>
);
