import { codes, QuasitError } from "@quasit/core";

import type { Overlay } from "../../overlay/parse.js";

/** Who a commit names as its author and committer. */
export interface CommitIdentity {
  readonly name: string;
  readonly email: string;
}

/** What `commit` writes: the overlay over its parent's tree, as one commit with that parent. */
export interface CommitRequest {
  /** The full object name of the only parent. */
  readonly parent: string;
  readonly overlay: Overlay;
  readonly author: CommitIdentity;
  /** Stored as given. */
  readonly message: string;
}

/**
 * A control character or `<` or `>` would end or forge a header line or the identity's email. Git silently drops white
 * space and `,:;"\'` from either end, and some versions `.` too, so the commit would not hold the identity given.
 */
const corrupting = /[\p{Cc}<>]/u;
const dropped = /^[ .,:;"\\']|[ .,:;"\\']$/;
/** Git stores a lone surrogate as U+FFFD, and `commit-tree` re-encodes a noncharacter, so neither is kept as given. */
const altered = (value: string) => !value.isWellFormed() || /\p{Noncharacter_Code_Point}/u.test(value);
const unicodeRule = "Expected well-formed Unicode text with no noncharacter";

/** The rule a name or an email breaks as a commit's author and committer, if it breaks one. */
export function identityRule(value: string) {
  if (!value) {
    return "Expected text";
  }
  if (corrupting.test(value)) {
    return "Expected no control character, < or >";
  }
  if (altered(value)) {
    return unicodeRule;
  }
  if (dropped.test(value)) {
    return "Expected no white space or . , : ; \" \\ ' at either end, which some versions of git drop";
  }
  return undefined;
}

/** The rule a commit message breaks, if it breaks one. */
export function messageRule(message: string) {
  if (!message) {
    return "Expected text";
  }
  // Git refuses one as well, but only after the tree is written and with no word of which field holds it.
  if (message.includes("\0")) {
    return "Expected no NUL";
  }
  return altered(message) ? unicodeRule : undefined;
}

/** Refuse what would corrupt the commit object or change what it says, before anything is written. */
export function checkCommit({ author, message }: CommitRequest) {
  const fields = [
    ["author name", identityRule(author.name)],
    ["author email", identityRule(author.email)],
    ["message", messageRule(message)],
  ] as const;
  for (const [field, rule] of fields) {
    if (rule !== undefined) {
      throw new QuasitError(codes.invalid, "Commit " + field + ": " + rule);
    }
  }
}
