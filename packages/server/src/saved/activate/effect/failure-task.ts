import { Ajv, type ErrorObject } from "ajv";

import type { JsonObject } from "@quasit/core";

import type { Notice } from "../../../runs/failure-notifier.js";

import { type Blocker, reachOf } from "./reach.js";
import type { Situation } from "./situation.js";
import { authorityOf, type Started } from "./workflow.js";

const any = "text";
const run = { task: any, runId: any };
const workflow = { workflow: any, name: any };
const coded = { code: any };

/** What each notice can have, with as little and with as much as there can be. The values stand for any text. */
const notices: { readonly [Event in Notice["event"]]: readonly Omit<Extract<Notice, { event: Event }>, "event">[] } = {
  "run failed": [
    { ...run, ...coded },
    { ...run, ...coded, ...workflow },
  ],
  "run refused": [
    { task: any, ...workflow, ...coded },
    { ...run, ...workflow, ...coded },
  ],
  "source failing": [{ task: any, ...workflow, source: any, ...coded }],
  "run interrupted": [run, { ...run, ...workflow }],
  "workflow broken": [{ ...workflow, ...coded }],
  "connection broken": [{ name: any, ...coded }],
  "pull refused": [
    { ...coded, from: any },
    { ...coded, from: any, to: any },
  ],
};

/** Whether only the text of a member is refused, which another notice of its kind can have otherwise. */
const isOfText = ({ instancePath, keyword }: ErrorObject) =>
  instancePath !== "" && instancePath !== "/event" && keyword !== "type";

/** Whether there can be a notice that the schema takes. */
function takesNotices(schema: JsonObject) {
  const validate = new Ajv({ strict: true, ownProperties: true, allErrors: true }).compile(schema);
  return Object.entries(notices).some(([event, given]) =>
    given.some(members => validate({ event, ...members }) || validate.errors?.every(isOfText)),
  );
}

/** The failure task is started by the settings like that of a workflow, with a notice for its input. */
export function failureTaskState(situation: Situation, id: string): Started {
  const { closure, used, taskIds, blockers } = reachOf(situation, id);
  const contract = situation.tasks.get(id)?.contract;
  const refusal: Blocker[] =
    contract && !takesNotices(contract.input) ? [{ code: "notices_refused", kind: "task", id }] : [];
  return {
    faults: [...blockers, ...refusal].map(blocker => ({ of: id, blocker })),
    taskIds,
    reach: [closure, authorityOf(situation, used)],
    given: "",
  };
}
