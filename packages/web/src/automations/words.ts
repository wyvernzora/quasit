import { count } from "../runs/metrics.js";
import { dayStart, startedText } from "../runs/words.js";

/** The units the design writes an interval in, largest first: its id, its name in the unit select, and its seconds. */
export const units = [
  { id: "h", name: "hours", seconds: 3600 },
  { id: "min", name: "minutes", seconds: 60 },
  { id: "s", name: "seconds", seconds: 1 },
] as const;

export type Unit = (typeof units)[number]["id"];

/** The seconds in one of a unit. */
export const unitSeconds = (unit: Unit) => units.find(each => each.id === unit)?.seconds ?? 1;

/**
 * An interval in seconds as the design writes it: in the largest unit that divides it at least twice, so a minute is
 * "60 s" and two are "2 min", an hour "60 min" and six "6 h".
 */
export function interval(seconds: number): { readonly every: number; readonly unit: Unit } {
  const unit = units.find(each => seconds >= 2 * each.seconds && seconds % each.seconds === 0) ?? units[2];
  return { every: seconds / unit.seconds, unit: unit.id };
}

/** An interval in words, "60 s", "2 min" or "6 h". */
export const everyText = (seconds: number) => {
  const { every, unit } = interval(seconds);
  return String(every) + " " + unit;
};

/**
 * When an automation's newest run started, as the list says it: the time alone for a run of today, else with its day.
 */
export const lastRunText = (at: number, now: number) => startedText(at, now).replace(/^Today /, "");

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

/** When a schedule comes due, in the browser's time zone: "09:15" today, "tomorrow 07:00", "Mon 4 Jan 2027 07:00". */
export function nextText(at: number, now: number) {
  const days = Math.round((dayStart(at) - dayStart(now)) / 86_400_000);
  const year = new Date(at).getFullYear();
  const day = date.format(at) + (year === new Date(now).getFullYear() ? "" : " " + String(year));
  return ((["", "tomorrow"][days] ?? day) + " " + clock.format(at)).trimStart();
}

/** A trigger in words: what a poll does in a sentence, or a schedule's expression and its zone, UTC when it names none. */
export type TriggerWords = { readonly text: string } | { readonly cron: string; readonly zone: string };

/** The same words as one line of plain text, for a sentence such as a toast. */
export const wordsText = (words: TriggerWords) => ("text" in words ? words.text : words.cron + ", " + words.zone);

const two = (value: number) => String(value).padStart(2, "0");

/**
 * The line under an automation's chart: its runs of the last 24 hours and how many failed, with the time of the one
 * failure when there was exactly one and its time is known.
 */
export function daySum(runs: number, failed: number, failedAt?: number) {
  const total = count(runs) + (runs === 1 ? " run" : " runs") + " in the last 24 hours";
  if (runs === 0) {
    return total + ".";
  }
  const at = failed === 1 && failedAt !== undefined ? new Date(failedAt) : undefined;
  return (
    total +
    ", " +
    count(failed) +
    " failed" +
    (at ? " at " + two(at.getHours()) + ":" + two(at.getMinutes()) : "") +
    "."
  );
}
