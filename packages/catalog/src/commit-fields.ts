import { codes, QuasitError } from "@quasit/core";

import type { Overlay } from "./overlay.js";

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
const unicode = "Expected well-formed Unicode text with no noncharacter";

function checkIdentity(field: string, value: string) {
  const reason = !value
    ? "Expected text"
    : corrupting.test(value)
      ? "Expected no control character, < or >"
      : altered(value)
        ? unicode
        : dropped.test(value)
          ? "Expected no white space or . , : ; \" \\ ' at either end, which some versions of git drop"
          : "";
  if (reason) throw new QuasitError(codes.invalid, "Commit " + field + ": " + reason);
}

/** Refuse what would corrupt the commit object or change what it says, before anything is written. */
export function checkCommit({ author, message }: CommitRequest) {
  checkIdentity("author name", author.name);
  checkIdentity("author email", author.email);
  if (!message) throw new QuasitError(codes.invalid, "Commit message: Expected text");
  // Git refuses one as well, but only after the tree is written and with no word of which field holds it.
  if (message.includes("\0")) throw new QuasitError(codes.invalid, "Commit message: Expected no NUL");
  if (altered(message)) throw new QuasitError(codes.invalid, "Commit message: " + unicode);
}
