import { counted } from "../draft/words.js";
import type { Read } from "../saved/store.js";

import type { LiveVersion } from "./live-version.js";

const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dayOfYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Which version is live and since when, in the browser's time zone, with the year in another one. */
export function versionSub({ version, since }: LiveVersion, now: number) {
  if (version === "0") {
    return "Nothing published yet";
  }
  if (since === undefined) {
    return "Version " + version;
  }
  const isThisYear = new Date(since).getFullYear() === new Date(now).getFullYear();
  return `Version ${version}, ${(isThisYear ? day : dayOfYear).format(since)}, ${time.format(since)}`;
}

/** What the header shows, each as it was read last. */
export interface Shown {
  readonly version: LiveVersion;
  readonly changed: Read<number>;
  /** Why another version can be live by now, if what is live could not be read again. */
  readonly unread: string | undefined;
}

/**
 * The header button's words: while the draft changes any task, the draft and how many; else what is live. What could not
 * be read again is told in place of either.
 */
export function buttonWords({ version, changed, unread }: Shown, now: number) {
  const isDraft = Boolean(changed.value);
  const notRead =
    changed.error !== undefined ? "Draft not read" : unread === undefined ? undefined : "Version not read";
  const read = changed.value ? counted(changed.value, "changed task") : versionSub(version, now);
  return { isDraft, isFailed: notRead !== undefined, label: isDraft ? "Draft" : "Published", sub: notRead ?? read };
}
