import type { RunSelectors } from "../../../dist/durable/admission/selectors.js";
import type { KeyRing } from "../../../dist/durable/key-ring.js";
import { openRecord, sealRecord } from "../../../dist/durable/sealed-record.js";
import { builtRing } from "../durable/built-ring.ts";

/** A record of the tests alone. No frame of a run holds selectors yet. */
const placeOf = (lineage: string) => ({ lineage, path: "0", kind: "selectors of a test", version: 1 });
const maxBytes = 1_000_000;

export const sealSelectors = (id: string, selectors: RunSelectors, keys: KeyRing = builtRing) =>
  sealRecord(JSON.stringify(selectors), placeOf(id), { keys, maxBytes });

export const openSelectors = async (id: string, sealed: string) =>
  JSON.parse(await openRecord(sealed, placeOf(id), { keys: builtRing, maxBytes })) as RunSelectors;
