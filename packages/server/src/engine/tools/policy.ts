import type { ToolBinding, ToolPolicy } from "@quasit/core";

import { deleteContract, getContract, listContract, setContract } from "./key-value-contracts.js";

const keyValueNames = new Set([getContract, setContract, deleteContract, listContract].map(({ name }) => name));

/** What `toolPolicy` answers for one of the server's own tools, by its name. */
export const mayCallOwn = (name: string, { with: pins }: Pick<ToolBinding, "with">) =>
  !keyValueNames.has(name) || typeof pins?.namespace === "string";

/**
 * Grant every binding a manifest requests, except a key-value tool whose binding does not pin a string `namespace`
 * through `with`. The namespace is the manifest's decision, so no caller, and no model in particular, can reach another.
 * The engine checks the pinned value against the contract's pattern.
 */
export const toolPolicy: ToolPolicy = (_caller, binding, target) =>
  target.kind !== "host" || mayCallOwn(target.contract.name, binding);
