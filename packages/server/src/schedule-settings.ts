import { Cron } from "croner";

import type { Trigger } from "@quasit/core";

/** The nicknames that croner maps to five-field expressions, case ignored. It throws for `@reboot`. */
const nicknames = ["@yearly", "@annually", "@monthly", "@weekly", "@daily", "@midnight", "@hourly"];

function knownZone(zone: string) {
  try {
    return Boolean(new Intl.DateTimeFormat("en-US", { timeZone: zone }));
  } catch {
    return false;
  }
}

/**
 * Read the `with` of a builtin `schedule` trigger. Croner parses the expression and computes every time it names. The
 * checks here keep out what croner would read as something else: a string with `:` is a one-off date to croner and an
 * empty zone is the machine's own. Six or seven fields would add seconds or years, which five-part mode refuses too.
 */
export function scheduleOf(trigger: Trigger, fail: (problem: string) => Error): Cron {
  if (trigger.every !== undefined) throw fail("A schedule trigger takes no every");
  const { cron, timezone = "UTC", ...rest } = trigger.with;
  const unknown = Object.keys(rest)[0];
  if (unknown !== undefined) throw fail("Unknown schedule setting " + unknown);
  if (typeof cron !== "string") throw fail("Expected a cron expression as text");
  if (typeof timezone !== "string" || !knownZone(timezone)) throw fail("Expected a known time zone name");
  const pattern = cron.trim();
  if (pattern.includes(":") || !(nicknames.includes(pattern.toLowerCase()) || pattern.split(/\s+/).length === 5))
    throw fail("Expected five cron fields or a nickname");
  let schedule: Cron;
  try {
    schedule = new Cron(pattern, { mode: "5-part", fixedTimeRule: "no-wildcard", timezone });
  } catch {
    // Croner's message can quote the expression, and log lines quote no setting.
    throw fail("The cron expression is not valid");
  }
  if (!schedule.nextRun(new Date())) throw fail("The cron expression never matches");
  return schedule;
}
