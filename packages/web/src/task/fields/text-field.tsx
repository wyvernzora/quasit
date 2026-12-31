import { cn } from "../../components/ui/utils.js";
import { control, FormField, invalid } from "../../controls/form.js";
import type { Evidence } from "../../draft/edits/evidence.js";

import { fromTextArea, inTextArea } from "./text.js";

interface Props {
  /** The field's key, unique on the page. */
  readonly name: string;
  readonly label: string;
  /** The text last saved, whose line ends every edit keeps. */
  readonly original: string;
  readonly text: string;
  readonly evidence: Evidence;
  readonly onType: (text: string) => void;
}

const statusWords = { unchecked: "Not checked", pending: "Checking…", valid: "No problems", invalid: undefined };

/** A field of authored text, which it hands on as typed, whatever is wrong with it. */
export function TextField({ name, label, original, text, evidence, onType }: Props) {
  const { status, problems } = evidence;
  const error = problems.length > 0 ? problems.join("; ") : undefined;
  return (
    <FormField name={name} label={label} error={error} help={statusWords[status]}>
      <textarea
        {...invalid(name, error)}
        spellCheck={false}
        className={cn(control, "font-mono text-[12.5px]")}
        value={inTextArea(text)}
        onChange={({ target }) => {
          onType(fromTextArea(original, target.value));
        }}
      />
    </FormField>
  );
}
