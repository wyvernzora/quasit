import { cn } from "../../components/ui/utils.js";
import { control, FormField, invalid } from "../../controls/form.js";

import { fromTextArea, inTextArea } from "./text.js";

interface Props {
  /** The field's key, unique on the page. */
  readonly name: string;
  readonly label: string;
  /** The text last saved, whose line ends every edit keeps. */
  readonly original: string;
  readonly text: string;
  readonly error: string | undefined;
  readonly rows: number;
  readonly onType: (text: string) => void;
}

/** A field of authored text, which it hands on as typed, whatever is wrong with it. */
export const TextField = ({ name, label, original, text, error, rows, onType }: Props) => (
  <FormField name={name} label={label} error={error}>
    <textarea
      {...invalid(name, error)}
      autoComplete="off"
      spellCheck={false}
      rows={rows}
      className={cn(
        control,
        "resize-y px-2.5 py-2 font-mono text-[12.5px] leading-[19px] whitespace-pre aria-[invalid=true]:px-2",
      )}
      value={inTextArea(text)}
      onChange={({ target }) => {
        onType(fromTextArea(original, target.value));
      }}
    />
  </FormField>
);

/** The rows of boxes side by side: one more than the longest text has lines, up to a height a page still holds. */
export const rowsFor = (...texts: readonly string[]) =>
  Math.min(28, Math.max(...texts.map(text => text.split("\n").length)) + 1);
