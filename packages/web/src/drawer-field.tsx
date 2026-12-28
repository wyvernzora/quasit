import type { ReactNode } from "react";

import type { FormErrors, FormField } from "./connection-form.js";
import { errorId, fieldId } from "./field-id.js";
import { FieldError } from "./form-controls.js";

interface Props {
  readonly name: FormField;
  readonly label: string;
  readonly help: string;
  readonly errors: FormErrors;
  /** What is told under the control, before the help. */
  readonly under?: ReactNode;
  readonly children: ReactNode;
}

/** A labelled field of the drawer as the design lays one out: its label, its control, its help, then why it was refused. */
export function DrawerField({ name, label, help, errors, under, children }: Props) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId(name)} className="font-semibold">
        {label}
      </label>
      {children}
      {under}
      <span className="text-[12.5px] text-ink-2">{help}</span>
      {errors[name] !== undefined && <FieldError id={errorId(name)}>{errors[name]}</FieldError>}
    </div>
  );
}
