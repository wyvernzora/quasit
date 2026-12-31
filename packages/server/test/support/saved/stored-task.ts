import { preparationAbis } from "../../../dist/saved/prepare/product.js";
import type { PreparationRequest } from "../../../dist/saved/prepare/outcome.js";
import type { ObjectId, VersionId } from "../../../dist/saved/identity/ids.js";
import type { LinkedBinding } from "../../../dist/saved/link/target.js";
import { encodeTask, taskDigest, type TaskFields } from "../../../dist/saved/save/authored.js";

import { plainContract } from "./contract.ts";

export type StoredFields = Partial<TaskFields<LinkedBinding>>;

/** A stored task, as the set that selects it tells of it. */
export function stored(given: StoredFields): PreparationRequest {
  const fields = {
    name: "one",
    driver: "typescript" as const,
    source: "export default () => 1;",
    options: "{}",
    ...plainContract,
    tools: [],
    ...given,
  };
  const { name, driver } = fields;
  return {
    taskId: "a" as ObjectId,
    versionId: "a-v1" as VersionId,
    name,
    driver,
    authoredDigest: taskDigest(fields),
    abi: preparationAbis[driver],
    authored: encodeTask(fields),
  };
}
