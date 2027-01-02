import { deleteContract, getContract, listContract, setContract } from "./key-value-contracts.js";
import { claimContract, releaseContract } from "./lease.js";
import { approvalContract, forContract, untilContract } from "./wait.js";

/** What a tool of the server's own does with what the server stores, or that its run waits. */
export type LocalEffect = "read" | "change" | "wait";

/** The server's own tools that durable runs know, by name. A tool that is not here is refused, whatever it says it does. */
export type LocalTools = ReadonlyMap<string, LocalEffect>;

export const localTools: LocalTools = new Map<string, LocalEffect>([
  [getContract.name, "read"],
  [listContract.name, "read"],
  [setContract.name, "change"],
  [deleteContract.name, "change"],
  [claimContract.name, "change"],
  [releaseContract.name, "change"],
  [untilContract.name, "wait"],
  [forContract.name, "wait"],
  [approvalContract.name, "wait"],
]);
