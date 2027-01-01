import type { JsonObject } from "@quasit/core";

import { asAdmin } from "../store/admin.ts";
import { binding } from "../check-workspace.js";
import { repository } from "../ref-workspace.js";

import { admitted, type Desk, type Hosted, hostedProcess, recordedStep } from "./hosted.ts";
import type { HostedOptions } from "./hosting.ts";
import { model, modelKey } from "./model-server.ts";

/** An inference task that may call `desk/look`, and has to answer with whether it is done. */
export const askingTask = {
  "tasks/jobs/root/task.yaml": `description: Asks\ndriver: inference\nmodel: ${model}\ninput: { type: object }
output: { type: object, properties: { done: { type: boolean } }, required: [done] }
tools:\n${binding("look", "desk/look")}`,
  "tasks/jobs/root/task.md": "Look, then answer.\n",
};

/** The reply that calls the tool, and the one that answers the task. */
export const look = { call: "look", input: {} };
export const submit = (input: JsonObject = { done: true }) => ({ call: "submit_response", input });

export const admittedAsking = async (
  stored: Hosted,
  { connections }: Desk,
  files: Record<string, string> = askingTask,
) => admitted(stored, await repository(files), { connections, input: { note: "sentinel-input" } });

/** A host whose requests to models go to the provider, and have a key unless the options say otherwise. */
export const askingProcess = (
  { database }: Hosted,
  { connections }: Desk,
  { url }: { url: string },
  options: HostedOptions = {},
) => hostedProcess(database, { connections, models: { url, key: modelKey }, ...options });

/** What is charged, in order: the place of each request, and the tokens that it used or null while nobody told them. */
export async function charged(database: string) {
  const { rows } = await asAdmin(
    "SELECT path || ' ' || attempt AS place, used_tokens::int AS used FROM quasit_model_spend ORDER BY path, attempt",
    database,
  );
  return (rows as { place: string; used: number | null }[]).map(({ place, used }) => [place, used]);
}

/** What the run recorded of the request with this path, whose first step has this number. */
export const requestAt = async (database: string, id: string, [step, path]: readonly [step: number, path: string]) => ({
  ask: await recordedStep(database, id, step, { kind: "ask", path }),
  answer: await recordedStep(database, id, step + 1, { kind: "answer", path }),
});
