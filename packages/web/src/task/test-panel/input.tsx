import { errorId, fieldId } from "../../controls/field-id.js";
import { control, FieldError } from "../../controls/form.js";
import { useSay } from "../../controls/toast.js";
import { JsonField } from "../../json/field.js";
import type { Schema } from "../../json/served-schema.js";

import { openedText, openFrom, settleSource, type TestSource } from "./source.js";

interface Props {
  readonly taskId: string;
  readonly source: TestSource | undefined;
  readonly input: string;
  readonly error: string | undefined;
  readonly setInput: (input: string) => void;
  readonly schema: Schema | undefined;
}

/**
 * The test's input as the design draws it: a select of where it comes from, **Typed** and, where the panel was opened
 * from a run, **From** it, which takes its input and answers again; and the JSON text. Typing leaves it chosen.
 */
export function TestInput({ taskId, source, input, error, setInput, schema }: Props) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId("test-source")} className="font-semibold">
        Input
      </label>
      <SourceSelect {...{ taskId, source }} />
      <JsonField name="test-input" label="Test input as JSON" {...{ text: input, schema, error }} onChange={setInput} />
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
        if (source && event.target.value === "source") {
          openFrom(taskId, source.run);
          say(openedText(source.run), "info");
        } else {
          settleSource(taskId, { choice: "typed" });
        }
      }}
    >
      <option value="typed">Typed</option>
      {source && <option value="source">From {source.run.name}</option>}
    </select>
  );
}
