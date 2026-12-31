import { codes, QuasitError } from "@quasit/core";

const refusals = {
  too_large: [codes.limit, "The body has too many bytes"],
  too_deep: [codes.limit, "The body is nested too deeply"],
  too_many_values: [codes.limit, "The body has too many values"],
  repeated_name: [codes.invalid, "The body repeats a name in one object"],
  /**
   * Not UTF-8, not JSON, or JSON with a string that is not well-formed Unicode or a number that overflows. A number that
   * is rounded, or becomes zero, is taken as `JSON.parse` takes it.
   */
  malformed: [codes.invalid, "The body is not well-formed JSON in UTF-8"],
  unsupported_encoding: [codes.invalid, "The body has a content encoding that is not read"],
  busy: [codes.busy, "Too many bodies are being read"],
  /** The caller stopped the read, or the body broke off. */
  aborted: [codes.cancelled, "The body was not read to its end"],
} as const;

export type BodyRefusalReason = keyof typeof refusals;

/** Why a body is not read. It holds nothing of the body, and no cause, since a parser's error can quote the text. */
export class BodyRefusal extends QuasitError {
  override name = "BodyRefusal";

  constructor(readonly reason: BodyRefusalReason) {
    const [code, message] = refusals[reason];
    super(code, message);
    // Until its stack is read, an error holds what each method on the stack ran on, and so the whole body.
    Reflect.get(this, "stack");
  }
}
