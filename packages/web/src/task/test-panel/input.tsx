import { useEffect, useRef } from "react";

import { cn } from "../../components/ui/utils.js";
import { errorId, fieldId } from "../../controls/field-id.js";
import { control, FieldError, invalid } from "../../controls/form.js";
import { shortRun } from "../../runs/words.js";
import { useSay } from "../../controls/toast.js";

import { chooseTyped, openedText, openFromRun, settled, type TestSource } from "./source.js";

interface Props {
  readonly task: string;
  readonly source: TestSource | undefined;
  readonly input: string;
  readonly error: string | undefined;
  readonly setInput: (input: string) => void;
  /** Called when choosing Typed drops a run not yet taken, whose pins then have nothing to send. */
  readonly unpin: () => void;
  readonly shown: boolean;
}

/**
 * The test's input as the design draws it: a select of where it comes from, **Typed** or, while the panel has a
 * source run, **From run**, which takes that run's input and answers again as opening the panel from the run does,
 * and Typed before they were taken drops the run; and the JSON text, which takes the focus when the panel is opened
 * from a run. Typing leaves the select as it is.
 */
export function TestInput({ task, source, input, error, setInput, unpin, shown }: Props) {
  const say = useSay();
  const text = useFocusOnOpen(task, shown && source?.focus === true);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId("test-source")} className="font-semibold">
        Input
      </label>
      {sourceSelect({ task, source, unpin, say })}
      <textarea
        ref={text}
        {...invalid("test-input", error)}
        aria-label="Test input as JSON"
        rows={Math.min(14, input.split("\n").length + 1)}
        spellCheck={false}
        className={cn(control, "resize-y p-2 font-mono text-[12px] leading-[18px] whitespace-pre")}
        value={input}
        onChange={event => {
          setInput(event.target.value);
        }}
      />
      {error !== undefined && <FieldError id={errorId("test-input")}>{error}</FieldError>}
    </div>
  );
}

/** The text's ref, which takes the focus once `focus` is set, as opening the panel from a run asks. */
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

interface SourceSelect {
  readonly task: string;
  readonly source: TestSource | undefined;
  readonly unpin: () => void;
  readonly say: ReturnType<typeof useSay>;
}

function sourceSelect({ task, source, unpin, say }: SourceSelect) {
  return (
    <select
      id={fieldId("test-source")}
      className={control}
      value={source?.choice ?? "typed"}
      onChange={event => {
        if (event.target.value === "typed") {
          if (chooseTyped(task)) {
            unpin();
          }
        } else if (source) {
          openFromRun(task, source.runId);
          say(openedText(source.runId), "info");
        }
      }}
    >
      <option value="typed">Typed</option>
      {source && <option value="run">From run {shortRun(source.runId)}</option>}
    </select>
  );
}
