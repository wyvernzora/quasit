import { codes, QuasitError } from "@quasit/core";

const fullObjectName = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Refuse anything but a full lowercase object name, of either object format, before it reaches git. */
export function checkObjectName(commit: string) {
  if (!fullObjectName.test(commit)) {
    throw new QuasitError(codes.invalid, "Expected a full object name: " + commit);
  }
  return commit;
}

/** Refuse anything but a full object name of one repository's `length`. */
export function fullNameOf(length: number) {
  return (commit: string) => {
    if (checkObjectName(commit).length !== length) {
      throw new QuasitError(codes.invalid, "Expected a full object name: " + commit);
    }
    return commit;
  };
}
