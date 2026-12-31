import { createHash } from "node:crypto";

import type { Digest, VersionId } from "../identity/ids.js";

import { encodeFields } from "./fields.js";

const derived = (...fields: readonly string[]) =>
  createHash("sha256")
    .update(encodeFields(["quasit saved ID 1", ...fields]))
    .digest("hex");

/** Of the one version that a command can make of a member, since it is carried out once at most. */
export const versionIdOf = (seed: string, kind: "task" | "case", id: string) => derived(seed, kind, id) as VersionId;

/** Of a snapshot with these members. The digest covers all of them, so other members give another ID. */
export const snapshotIdOf = (seed: string, membership: Digest) => derived(seed, "snapshot", membership);
