import type { ContractLimits } from "./contracts.js";

export interface SelectionLimits extends ContractLimits {
  /** Tasks and cases of the whole snapshot, which all go to the process by their names. */
  readonly members: number;
  /** Of all versions, products and diagnostics that one check reads, together. */
  readonly recordBytes: number;
}

/** A selection that is over one of them is not checked at all, rather than in part. */
export const selectionLimits: SelectionLimits = {
  members: 10_000,
  recordBytes: 64 * 1024 * 1024,
  contractBytes: 8 * 1024 * 1024,
  contractTimeoutMs: 10_000,
};
