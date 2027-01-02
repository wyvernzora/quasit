import type { ComponentProps, ReactNode } from "react";

import { cn } from "../components/ui/utils.js";

import { errorId, fieldId } from "./field-id.js";
import { Icon } from "./icon.js";

export { fieldId };

/** A field's look as the design draws it, a refused one with a red border twice as thick. */
export const control =
  "min-h-[34px] max-w-full rounded-md border border-input bg-card px-[9px] py-1 font-normal focus-visible:outline-solid " +
  "aria-[invalid=true]:border-2 aria-[invalid=true]:border-bad";

/** Why a field was refused, under it in red with its icon. */
export function FieldError({ id, children }: { readonly id?: string; readonly children: ReactNode }) {
  return (
    <span id={id} className="flex items-center gap-1.5 font-semibold text-bad [overflow-wrap:anywhere]">
      <Icon name="failed" />
      {children}
    </span>
  );
}

interface FieldProps {
  /** The field's key, which names its control's ID and its error's. */
  readonly name: string;
  readonly label: ReactNode;
  readonly mono?: boolean;
  readonly help?: ReactNode;
  readonly error: string | undefined;
  readonly children: ReactNode;
}

/** A labelled field: its label, its control, why it was refused, and its help. */
export function FormField({ name, label, mono = false, help, error, children }: FieldProps) {
  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor={fieldId(name)}
        className={cn("font-semibold", mono && "font-mono text-[12.5px]")}
        // Of itself a label focuses only a form control, which an editor is not.
        onClick={() => document.getElementById(fieldId(name))?.focus()}
      >
        {label}
      </label>
      {children}
      {error !== undefined && <FieldError id={errorId(name)}>{error}</FieldError>}
      {help !== undefined && <span className="text-[12.5px] text-ink-2">{help}</span>}
    </div>
  );
}

/** The ARIA attributes of a field's control by its key and whether it was refused. */
export const invalid = (name: string, error: string | undefined) => ({
  id: fieldId(name),
  "aria-invalid": error !== undefined,
  ...(error !== undefined && { "aria-describedby": errorId(name) }),
});

/** A fieldset with its legend, as the design boxes the trigger and the fixed input. */
export function Fieldset({ legend, children, ...props }: ComponentProps<"fieldset"> & { readonly legend: string }) {
  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-2.5 rounded-lg border border-border px-3.5 pt-3 pb-3.5"
      {...props}
    >
      <legend className="px-1.5 font-semibold">{legend}</legend>
      {children}
    </fieldset>
  );
}
