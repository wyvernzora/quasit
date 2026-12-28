import type { Starter } from "../tasks/entries.js";

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

/** The start of a day, in the browser's time zone. */
const day = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/**
 * When a workflow next runs, as the design words it: "Off" when switched off, "Blocked" when the server has a problem
 * with it, else the time the server's scheduler holds, within the hour as "in 42 s" or "in 12 min", later as "17:40",
 * "07:00 tomorrow" or "24 Dec 07:00", in the browser's time zone, and a dash when the server gives no time.
 */
export function nextRunText(status: Starter["status"], nextAt: number | undefined, now: number) {
  if (status === "off") {
    return "Off";
  }
  if (status === "broken") {
    return "Blocked";
  }
  if (nextAt === undefined) {
    return "—";
  }
  const seconds = Math.max(0, Math.ceil((nextAt - now) / 1000));
  if (seconds < 60) {
    return "in " + String(seconds) + " s";
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return "in " + String(minutes) + " min";
  }
  const days = Math.round((day(nextAt) - day(now)) / 86_400_000);
  if (days === 0) {
    return clock.format(nextAt);
  }
  return days === 1 ? clock.format(nextAt) + " tomorrow" : date.format(nextAt) + " " + clock.format(nextAt);
}
