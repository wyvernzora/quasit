import { DBOS } from "@dbos-inc/dbos-sdk";

import type { FrameHead } from "../../../dist/durable/frames/seal.js";
import type { FrameKind } from "../../../dist/durable/frames/kinds.js";
import { frameVersion, openFrame } from "../../../dist/durable/frames/seal.js";
import { sealRecord } from "../../../dist/durable/sealed-record.js";
import { asAdmin } from "../store/admin.ts";

import { builtRing } from "./built-ring.ts";

/** A step that a run has saved, by the number that the library gave it. */
export interface SavedPlace<K extends FrameKind> {
  readonly id: string;
  readonly step: number;
  readonly head: FrameHead<K>;
}

const sealing = { keys: builtRing, maxBytes: 200_000_000 };

async function storedStep({ id, step }: SavedPlace<FrameKind>) {
  const saved = (await DBOS.listWorkflowSteps(id)) ?? [];
  const found = saved.find(({ functionID }) => functionID === step);
  return { output: found?.output, operation: { position: step, name: found?.name ?? "" } };
}

/** What the run has saved there. */
export async function savedBody<K extends FrameKind>(place: SavedPlace<K>) {
  const { output, operation } = await storedStep(place);
  return openFrame(output, { ...place.head, operation }, { ...sealing, lineage: place.id });
}

/** Put another body in place of the one that the run has saved there, sealed as its own would be. */
export async function forge(database: string, place: SavedPlace<FrameKind>, body: object) {
  const { id, step } = place;
  const head = { ...place.head, version: frameVersion };
  const { output, operation } = await storedStep(place);
  const sealed = await sealRecord(JSON.stringify({ ...head, body }), { lineage: id, ...head, operation }, sealing);
  const inText = (text: unknown) => JSON.stringify(text).slice(1, -1);
  return asAdmin(
    `UPDATE dbos.operation_outputs SET output = replace(output, $1, $2)
      WHERE workflow_uuid = $3 AND function_id = $4 AND strpos(output, $1) > 0`,
    database,
    [inText(output), inText(sealed), id, step],
  );
}
