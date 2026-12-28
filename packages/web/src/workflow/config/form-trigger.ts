import type { Stored } from "../../schema-form/values.js";
import type { Trigger } from "../../settings/document.js";
import { unitSeconds } from "../../workflows/words.js";

import type { WorkflowForm } from "./form.js";

/** The base's trigger with what the form changed of it, and the poll settings `poll`. */
export function triggerOf(form: WorkflowForm, shown: WorkflowForm, poll: Stored): Trigger {
  const trigger = new Map<string, unknown>(Object.entries(form.base.trigger));
  const moved = form.kind !== shown.kind;
  if (form.kind === "schedule") {
    if (!moved && form.cron === shown.cron && form.zone === shown.zone) {
      return form.base.trigger;
    }
    const settings = new Map(Object.entries(moved ? {} : (form.base.trigger.with ?? {})));
    if (moved || form.cron !== shown.cron) {
      settings.set("cron", form.cron);
    }
    if (moved || form.zone !== shown.zone) {
      if (form.zone === "") {
        settings.delete("timezone");
      } else {
        settings.set("timezone", form.zone);
      }
    }
    trigger.set("source", "schedule");
    trigger.delete("every");
    trigger.set("with", Object.fromEntries(settings));
    return Object.fromEntries(trigger) as unknown as Trigger;
  }
  if (moved || form.source !== shown.source) {
    trigger.set("source", form.source);
  }
  if (moved || form.every !== shown.every || form.unit !== shown.unit) {
    if (form.every === "") {
      trigger.delete("every");
    } else {
      trigger.set("every", Number(form.every) * unitSeconds(form.unit));
    }
  }
  if (poll === undefined) {
    trigger.delete("with");
  } else {
    trigger.set("with", poll);
  }
  return Object.fromEntries(trigger) as unknown as Trigger;
}
