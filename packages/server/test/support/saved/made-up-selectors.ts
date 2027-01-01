import type { RunSelectors } from "../../../dist/durable/admission/selectors.js";
import type { Digest, ObjectId, VersionId } from "../../../dist/saved/identity/ids.js";

const digest = (digit: string) => digit.repeat(64) as Digest;
const root = "t1" as ObjectId;

/** Selectors of no stored version, for what only compares or seals them. */
export const madeUpSelectors: RunSelectors = {
  form: 1,
  epoch: "engine-retained",
  origin: "request",
  basis: { kind: "live", activationId: "a1" },
  settings: { id: "s1", digest: digest("4") },
  snapshot: { id: "d1", membershipDigest: digest("5") },
  validation: { id: "e1", checksum: digest("6") },
  root,
  tasks: [
    {
      id: root,
      version: "v1" as VersionId,
      name: "greet",
      driver: "typescript",
      authored: digest("7"),
      abi: "typescript-2",
      product: digest("8"),
      bindings: [],
    },
  ],
};
