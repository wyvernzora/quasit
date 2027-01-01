import { expect, onTestFinished } from "vitest";

import type { RunSelectors } from "../../../src/durable/admission/selectors.js";
import { liveTasks } from "../../../src/saved/activate/effect/live-tasks.js";
import { reachOf } from "../../../src/saved/activate/effect/reach.js";
import { situationOf } from "../../../src/saved/activate/effect/situation.js";
import { decodeSettings } from "../../../src/saved/activate/settings/form.js";
import { authorityKeys } from "../../../src/saved/admit/access.js";
import { runTerms } from "../../../src/saved/admit/terms.js";
import type { CheckResult } from "../../../src/saved/check/result.js";
import type { CheckRules } from "../../../src/saved/check/rules.js";
import type { CheckSubject } from "../../../src/saved/check/subject.js";
import type { ObjectId } from "../../../src/saved/identity/ids.js";
import { preparationLimits } from "../../../src/saved/prepare/limits.js";
import { preparationAbis } from "../../../src/saved/prepare/product.js";
import { prepareTask } from "../../../src/saved/prepare/task.js";
import { publish } from "../../../src/saved/publish/gated.js";
import type { Rechecking } from "../../../src/saved/recheck/accept.js";
import { coveringCheck } from "../../../src/saved/recheck/covering.js";
import { acknowledge } from "../../../src/saved/review/acknowledge.js";
import { examineReview } from "../../../src/saved/review/examine.js";
import { openReview } from "../../../src/saved/review/open.js";
import { taskFormats } from "../../../src/server/drivers.js";
import { readHeads } from "../../../src/store/saved/draft/heads.js";
import { authorityRows } from "../../../src/store/saved/operations/authorities.js";
import { activatedPair, heldSecrets, type SettingsRow, settingsRow } from "../../../src/store/saved/operations/live.js";
import type { decisions } from "../durable/decisions.js";
import { createTask } from "../durable/saves.js";

import { checker, staying } from "./checks.js";
import { completed, madeBy, mail, operationsOn, token } from "./operations.js";
import { published } from "./publishing.js";
import { opened, reviewWorkspace } from "./reviewing.js";
import { id as objectId } from "./saving.js";

type Check = (subject: CheckSubject) => Promise<CheckResult>;

const plain = "export default () => ({});\n";

const readSettings = `SELECT settings.id, settings.digest, settings.policy AS bytes FROM quasit_settings_version AS settings
  JOIN quasit_activation AS live ON live.settings_id = settings.id
  JOIN quasit_workspace AS head ON head.live_activation = live.id`;

const prepare = (request: Parameters<typeof prepareTask>[0]) =>
  Promise.resolve(prepareTask(request, taskFormats, preparationLimits));

/** Have this server prepare the tasks of these drivers for these ABIs, until the test ends. */
export function raiseAbis(raised: Partial<typeof preparationAbis>) {
  const abis = { ...preparationAbis };
  onTestFinished(() => void Object.assign(preparationAbis, abis));
  Object.assign(preparationAbis, raised);
}

/**
 * An installation with live code, really prepared: `caller` calls the prompt `prompted` and a tool of a connection, and
 * `alone` nothing. Its checks go by the settings that are live, and find nothing wrong unless they are told to.
 */
export async function recheckWorkspace(
  url: string,
  opening: Pick<ReturnType<typeof decisions>, "openStores">,
  firstCheck?: (callerId: ObjectId, mailId: ObjectId) => Check,
) {
  const reviewed = await reviewWorkspace(url, opening);
  const workspace = operationsOn(reviewed);
  const { reads } = reviewed.reviewing;
  const rules: CheckRules = {
    ...reviewed.rules,
    contextOf: async (session, scope) => {
      const { rows } = await session.query(readSettings);
      const [{ id, digest, bytes }] = rows as [SettingsRow];
      const connections = decodeSettings({ digest, bytes }).connections.map(one => ({
        ...{ id: one.id, name: one.name, destination: one.address, contracts: "1" },
      }));
      return { ...(await reviewed.rules.contextOf(session, scope)), settings: { id, digest }, connections };
    },
  };
  const checksOf = (check: Check = checker(), saving = reviewed.saving) =>
    reviewed.checks(check, { saving, rules, preparation: reviewed.coordinator(prepare, { saving }) }).selections;
  const reviewing = { ...reviewed.reviewing, rules };

  /** Review the draft, or go back to what an activation made live, accept all that is required, and make it live. */
  async function makeLive(sent: Readonly<Record<string, unknown>> = {}, check?: Check) {
    const { reviewId } = opened(await openReview(reviewing, await reviewed.reviewCommand(sent)));
    const reference = { reviewId, actor: "ann" };
    const examined = await examineReview({ ...reviewing, checks: checksOf(check) }, reference, staying());
    if (examined.state !== "finished") {
      throw new Error("Not finished: " + JSON.stringify(examined));
    }
    const required = examined.view.required.map(({ id }) => id);
    await acknowledge(reviewing, reference, required);
    const command = await reviewed.publicationCommand({ ...sent, reviewId, caseIds: undefined });
    return published(await publish({ ...reviewing, gates: workspace.operating.gates }, command)).result;
  }

  const [mailId = ""] = madeBy(completed(await workspace.change([mail, token])).result);
  workspace.offer(mailId, "mail");
  const { tasks } = await reviewed.edit(
    createTask("caller", plain, [
      { alias: "ask", select: "prompted" },
      { alias: "post", select: "mail/send", expected: { input: { type: "object" }, output: { type: "object" } } },
    ]),
    { ...createTask("prompted", "Answer kindly.\n"), driver: "inference", options: '{"model":"a/b"}' },
    createTask("alone", plain),
  );
  const taskOf = (name: string) => objectId(tasks.find(task => task.name === name)?.taskId ?? "");
  const callerId = taskOf("caller");
  const first = await makeLive({}, firstCheck?.(callerId, objectId(mailId)));

  /** What a run of this live task would be admitted with now, or the codes that it is refused with. */
  async function admission(root = callerId): Promise<RunSelectors | readonly string[]> {
    const live = await activatedPair(reads, (await readHeads(reads)).liveId);
    const stored = await settingsRow(reads, live.settingsId);
    const members = await liveTasks(reads, live.snapshotId, [root]);
    const situation = situationOf(decodeSettings(stored), members, [], await heldSecrets(reads));
    const reached = reachOf(situation, root).taskIds.flatMap(id => members.get(id) ?? []);
    const evidence = await coveringCheck(reads, live, reached);
    const authorities = await authorityRows(reads, authorityKeys(situation, root));
    const checked = evidence?.subject.tasks ?? [];
    const outcome = runTerms({ situation, checked, authorities }, { kind: "live", root });
    if (outcome.state === "refused" || !evidence) {
      return outcome.state === "refused" ? outcome.refusals.map(({ code }) => code) : ["no check"];
    }
    const { subject, checksum } = evidence;
    return {
      ...{ form: 1, epoch: "engine-1", origin: "request", root, tasks: outcome.terms.tasks },
      basis: { kind: "live", activationId: live.activationId },
      settings: { id: stored.id, digest: stored.digest },
      snapshot: { id: live.snapshotId, membershipDigest: subject.membershipDigest },
      validation: { id: subject.attemptId, checksum },
    };
  }

  return {
    ...reviewed,
    change: workspace.change,
    rows: workspace.rows,
    reads,
    callerId,
    promptedId: taskOf("prompted"),
    aloneId: taskOf("alone"),
    mailId: objectId(mailId),
    /** The publication that the tasks became live by. */
    first,
    makeLive,
    admission,
    /** The selectors of a run that is admitted. Any other answer fails the test. */
    admitted: async (root?: ObjectId) => {
      const selectors = await admission(root);
      expect(selectors).toHaveProperty("validation");
      return selectors as RunSelectors;
    },
    /** What a server with these decisions has the live code checked again with. */
    recheckingOn: (check?: Check, saving = reviewed.saving): Rechecking => ({
      ...{ decide: saving.decide, reads, rules, actor: "ben" },
      checks: checksOf(check, saving),
    }),
    /** Prepare the live tasks as this server does now. */
    prepareLive: async () => reviewed.coordinator(prepare).prepare({ snapshotId: first.snapshotId, tasks: "all" }),
    accepted: () =>
      reviewed.rowsOf(`SELECT publication_id AS "publicationId", validation_id AS "validationId"
        FROM quasit_abi_recheck ORDER BY products_digest`),
  };
}

export type RecheckWorkspace = Awaited<ReturnType<typeof recheckWorkspace>>;
