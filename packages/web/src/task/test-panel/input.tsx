import type { RefObject } from "react";

import { cn } from "../../components/ui/utils.js";
import { errorId, fieldId } from "../../controls/field-id.js";
import { control, FieldError, invalid } from "../../controls/form.js";
import { useSay } from "../../controls/toast.js";
import { shortRun } from "../../runs/words.js";

import { openedText, openFromRun, settleSource, type TestSource } from "./source.js";

interface Props {
  readonly taskId: string;
  readonly source: TestSource | undefined;
  readonly input: string;
  readonly error: string | undefined;
  readonly setInput: (input: string) => void;
  readonly text: RefObject<HTMLTextAreaElement | null>;
}

/**
 * The test's input as the design draws it: a select of where it comes from, **Typed** and, where the panel was opened
 * from a run, **From run**, which takes that run's input and answers again; and the JSON text. Typing leaves a run chosen.
 */
export function TestInput({ taskId, source, input, error, setInput, text }: Props) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId("test-source")} className="font-semibold">
        Input
      </label>
      <SourceSelect {...{ taskId, source }} />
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

function SourceSelect({ taskId, source }: Pick<Props, "taskId" | "source">) {
  const say = useSay();
  return (
    <select
      id={fieldId("test-source")}
      className={control}
      value={source?.choice ?? "typed"}
      onChange={event => {
        if (source && event.target.value === "run") {
          openFromRun(taskId, source.run);
          say(openedText(source.run.runId), "info");
        } else {
          settleSource(taskId, { choice: "typed" });
        }
      }}
    >
      <option value="typed">Typed</option>
      {source && <option value="run">From run {shortRun(source.run.runId)}</option>}
    </select>
  );
}
