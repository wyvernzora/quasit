/** Why a journal record is not written or not read, each of which a caller may handle in its own way. */
export const refusalCodes = {
  /** It is larger than its ceiling. */
  tooLarge: "record_too_large",
  /** The key it names is not in the ring. */
  keyMissing: "record_key_missing",
  /** It was changed, cut short, sealed for another place, or never sealed. */
  unreadable: "record_unreadable",
  /** It is not of the shape its kind has. */
  invalid: "record_invalid",
  /** It opened, but says it is of another kind, version or path than the one asked for. */
  mismatch: "record_mismatch",
} as const;

/** `rule` names the rule that was broken, in this package's words alone: nothing of the record may be in it. */
export class RecordRefusal extends Error {
  override name = "RecordRefusal";

  constructor(
    readonly code: (typeof refusalCodes)[keyof typeof refusalCodes],
    rule?: string,
  ) {
    super(rule === undefined ? code : `${code}: ${rule}`);
  }
}
