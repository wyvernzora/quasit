import type { Json } from "@quasit/core";

import type { OpenSelectors } from "../../../saved/read/argument.js";
import type { RunSelectors } from "../../admission/selectors.js";
import { encodeJson } from "../../encode-json.js";
import { maxRunBytes } from "../../journal/ceilings.js";
import type { KeyRing } from "../../key-ring.js";
import { maxEnvelopeBytes } from "../envelope.js";
import { openFrame, sealFrame } from "../seal.js";

import type { SavedRunBody } from "./body.js";

const head = { kind: "run", path: "0" } as const;

export const maxSelectorsBytes = 16 * 1024 * 1024;

/** The text in which selectors are kept in the clear. Refuses what is longer than they may be. */
export const selectorsText = (selectors: RunSelectors) => encodeJson(selectors as unknown as Json, maxSelectorsBytes);

/** The one argument of the run of this ID, which opens as that of no other. Refuses what could not be opened. */
export async function sealSavedRun(id: string, body: SavedRunBody, keys: KeyRing) {
  selectorsText(body.selectors);
  encodeJson(body.input, maxRunBytes);
  return sealFrame(head, body, { keys, lineage: id, maxBytes: maxEnvelopeBytes });
}

export const openSavedRun = (id: string, sealed: string, keys: KeyRing) =>
  openFrame(sealed, head, { keys, lineage: id, maxBytes: maxEnvelopeBytes });

/** For whoever needs to know no more of a run than what it selected. */
export const selectorsOpener =
  (keys: KeyRing): OpenSelectors =>
  async (id, sealed) =>
    (await openSavedRun(id, sealed, keys)).selectors;
