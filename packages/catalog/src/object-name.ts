import { codes, QuasitError } from "@quasit/core";

const objectName = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Refuse anything but a full lowercase object name, of either object format, before it reaches git. */
export function full(commit: string) {
  if (!objectName.test(commit)) throw new QuasitError(codes.invalid, "Expected a full object name: " + commit);
  return commit;
}
