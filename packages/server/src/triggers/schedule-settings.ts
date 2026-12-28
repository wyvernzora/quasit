import { Cron } from "croner";

import type { JsonObject } from "@quasit/core";

/** The nicknames that croner maps to five-field expressions, case ignored. It throws for `@reboot`. */
const nicknames = ["@yearly", "@annually", "@monthly", "@weekly", "@daily", "@midnight", "@hourly"];

function knownZone(zone: string) {
  try {
    return Boolean(new Intl.DateTimeFormat("en-US", { timeZone: zone }));
  } catch {
    return false;
  }
}

/** The time zone of a schedule that names none. */
export const defaultZone = "UTC";

/**
 * Refuse a trigger by a rule's error code, the field under the trigger that breaks it, such as `/with/cron`, and the
 * rule. Neither names a value, so a refusal quotes no setting.
 */
export type TriggerFail = (code: string, field: string, rule: string) => Error;

/**
 * Read the settings of a builtin `schedule` trigger. Croner parses the expression and computes every time it names. The
 * checks here keep out what croner would read as something else: a string with `:` is a one-off date to croner and an
 * empty zone is the machine's own. Six or seven fields would add seconds or years, which five-part mode refuses too.
 */
export function scheduleOf(every: number | undefined, settings: JsonObject, fail: TriggerFail): Cron {
  if (every !== undefined) {
    throw fail("every_unexpected", "/every", "A schedule takes no every");
  }
  const { cron, timezone = defaultZone, ...rest } = settings;
  const invalid = (field: string, rule: string) => fail("schedule_invalid", field, rule);
  if (Object.keys(rest).length) {
    throw invalid("/with", "Unknown schedule setting");
  }
  if (typeof cron !== "string") {
    throw invalid("/with/cron", "Expected a cron expression as text");
  }
  if (typeof timezone !== "string" || !knownZone(timezone)) {
    throw invalid("/with/timezone", "Expected a known time zone name");
  }
  const pattern = cron.trim();
  if (pattern.includes(":") || !(nicknames.includes(pattern.toLowerCase()) || pattern.split(/\s+/).length === 5)) {
    throw invalid("/with/cron", "Expected five cron fields or a nickname");
  }
  return cronSchedule(pattern, timezone, invalid);
}

function cronSchedule(pattern: string, timezone: string, invalid: (field: string, rule: string) => Error) {
  let schedule: Cron;
  try {
    schedule = new Cron(pattern, { mode: "5-part", fixedTimeRule: "no-wildcard", timezone });
  } catch {
    // Croner's message can quote the expression, and log lines quote no setting.
    throw invalid("/with/cron", "The cron expression is not valid");
  }
  if (!schedule.nextRun(new Date())) {
    throw invalid("/with/cron", "The cron expression never matches");
  }
  return schedule;
}
