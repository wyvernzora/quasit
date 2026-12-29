import { deleteContract, setContract } from "./key-value-contracts.js";
import { claimContract, releaseContract } from "./lease.js";

/** The names of the host's tools that change what the server stores. */
export const writingTools: ReadonlySet<string> = new Set(
  [claimContract, releaseContract, setContract, deleteContract].map(({ name }) => name),
);
