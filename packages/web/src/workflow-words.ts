import type { Trigger } from "./settings.js";
import { startedText } from "./run-words.js";
import { shortName } from "./task-sets.js";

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

/** When a workflow's newest run started, as the list says it: the time alone for a run of today, else with its day. */
export const lastRunText = (at: number, now: number) => startedText(at, now).replace(/^Today /, "");

/** A trigger in words: what a poll does in a sentence, or a schedule's expression and its zone, UTC when it names none. */
export type TriggerWords = { readonly text: string } | { readonly cron: string; readonly zone: string };

/** How the workflows list says a trigger: "polls claim-tickets every 60 s", or a schedule's expression and zone. */
export function triggerWords({ source, every, with: settings }: Trigger): TriggerWords {
  if (source === "schedule") {
    const { cron, timezone } = settings ?? {};
    return {
      cron: typeof cron === "string" ? cron : "",
      zone: typeof timezone === "string" && timezone !== "" ? timezone : "UTC",
    };
  }
  return { text: "polls " + shortName(source) + (every === undefined ? "" : " every " + everyText(every)) };
}

/** The same words as one line of plain text, for a sentence such as a toast. */
export const wordsText = (words: TriggerWords) => ("text" in words ? words.text : words.cron + ", " + words.zone);
