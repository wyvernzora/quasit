import { type compileSchema } from "@quasit/core";

export function feedback(validate: ReturnType<typeof compileSchema>) {
  const error = validate.errors?.[0];
  if (!error) {
    return "Invalid arguments";
  }
  const field: unknown = error.params.missingProperty ?? error.params.additionalProperty;
  return (
    error.instancePath +
    (typeof field === "string" ? "/" + field : "") +
    " " +
    (error.message ?? "Invalid arguments")
  )
    .trim()
    .slice(0, 256);
}
