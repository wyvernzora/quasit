import type { ReactNode } from "react";

import { cn } from "../../../components/ui/utils.js";
import { errorId, fieldId } from "../../../controls/field-id.js";
import { control, FieldError, invalid } from "../../../controls/form.js";

/** Why fields were refused, by their keys. */
export type FieldErrors = Readonly<Partial<Record<string, string>>>;

/** Those of them that there are. */
export const errorsOf = (errors: FieldErrors): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(errors).flatMap(([name, error]) => (error === undefined ? [] : [[name, error]])));

interface Props {
  readonly name: string;
  readonly label: string;
  readonly help?: string;
  readonly errors: FieldErrors;
  /** The control, and what is told under it before the help. */
  readonly children: ReactNode;
}

/** A labelled field of the drawer as the design lays one out: its label, its control, its help, then why it was refused. */
export function DrawerField({ name, label, help, errors, children }: Props) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId(name)} className="font-semibold">
        {label}
      </label>
      {children}
      {help !== undefined && <span className="text-[12.5px] text-ink-2">{help}</span>}
      {errors[name] !== undefined && <FieldError id={errorId(name)}>{errors[name]}</FieldError>}
    </div>
  );
}

interface Typing<Form> {
  readonly form: Form;
  readonly errors: FieldErrors;
  readonly onForm: (form: Form) => void;
}

/** What makes an input the one of a text of the form. */
export const inputsOf =
  <Name extends string, Form extends Readonly<Record<Name, string>>>({ form, errors, onForm }: Typing<Form>) =>
  (name: Name, look = "") => ({
    ...{ ...invalid(name, errors[name]), className: cn(control, look), autoComplete: "off", value: form[name] },
    onChange: (event: { target: { value: string } }) => {
      onForm({ ...form, [name]: event.target.value });
    },
  });

export const disabledLook = "read-only:border-disabled-border read-only:bg-disabled read-only:text-disabled-foreground";
