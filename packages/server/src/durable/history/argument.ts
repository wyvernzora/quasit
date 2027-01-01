/**
 * The one string among the arguments of a run, whether they were read or the run was given them. Of a text that the
 * library cannot decode it answers the text as it is stored, so the input need not be an array.
 */
export function soleArgument(
  input: unknown,
): { readonly sealed: string } | { readonly failure: "missing_input" | "invalid_shape" } {
  if (input === undefined || input === null) {
    return { failure: "missing_input" };
  }
  const sealed: unknown = Array.isArray(input) && input.length === 1 ? input[0] : undefined;
  return typeof sealed === "string" ? { sealed } : { failure: "invalid_shape" };
}
