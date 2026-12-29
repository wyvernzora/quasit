import { maxRunBytes } from "../journal/ceilings.js";

import type { EnvelopeBody } from "./kinds.js";
import { type FrameSealing, frameText, openFrame, sealFrame } from "./seal.js";

const head = { kind: "envelope", path: "0" } as const;

/**
 * The most bytes of an envelope's text: the largest input, and as much again for all else, which is above all the test
 * plan and the revisions. It is no run's own limit, since a run's limits are known only once its envelope is open.
 */
export const maxEnvelopeBytes = 2 * maxRunBytes;

type EnvelopeSealing = Omit<FrameSealing, "maxBytes">;

/** What `sealEnvelope` seals. Refuses all that it would refuse. */
export const envelopeText = (body: EnvelopeBody) => frameText(head, body, maxEnvelopeBytes);

export const sealEnvelope = (body: EnvelopeBody, sealing: EnvelopeSealing) =>
  sealFrame(head, body, { ...sealing, maxBytes: maxEnvelopeBytes });

export const openEnvelope = (sealed: unknown, sealing: EnvelopeSealing) =>
  openFrame(sealed, head, { ...sealing, maxBytes: maxEnvelopeBytes });
