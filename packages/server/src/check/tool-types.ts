import type { BindingCheck, ToolBinding } from "@quasit/core";
import type { ToolTypes } from "@quasit/driver-typescript";

/** What a caller sees of a binding: the target's contract once it binds, and nothing known otherwise. */
export function toolTypes({ alias, with: pins = {} }: ToolBinding, check: BindingCheck | undefined): ToolTypes {
  if (check?.status !== "bound") {
    return { alias, description: "" };
  }
  const { description, input, output } = check.contract;
  return { alias, description, input, output, pinned: Object.keys(pins) };
}
