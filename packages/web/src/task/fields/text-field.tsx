import type { ComponentProps } from "react";

import { FormField } from "../../controls/form.js";
import { JsonField } from "../../json/field.js";

import { fromTextArea } from "./text.js";

interface Props extends Omit<ComponentProps<typeof JsonField>, "onChange"> {
  /** The text last saved, whose line ends every edit keeps. */
  readonly original: string;
  readonly onType: (text: string) => void;
}

/** A field of authored JSON, which it hands on as typed, whatever is wrong with it. */
export const TextField = ({ original, onType, ...props }: Props) => (
  <FormField name={props.name} label={props.label} error={props.error}>
    <JsonField
      {...props}
      onChange={typed => {
        onType(fromTextArea(original, typed));
      }}
    />
  </FormField>
);
