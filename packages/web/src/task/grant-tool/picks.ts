import { useState } from "react";

import type { Offered } from "./offered.js";

const isOn = (offered: readonly Offered[], target: string) =>
  offered.some(each => each.target === target && each.off === undefined);

/** The `targets` picked that can still be granted: the same list while all can. */
export function stillPicked(targets: readonly string[], offered: readonly Offered[]) {
  return targets.every(target => isOn(offered, target)) ? targets : targets.filter(target => isOn(offered, target));
}

/** What was picked, in that order, of what is `offered`: what goes off is dropped, and not picked when it is back. */
export function usePicks(offered: readonly Offered[]) {
  const [picks, setPicks] = useState<readonly string[]>([]);
  const targets = stillPicked(picks, offered);
  if (targets !== picks) {
    setPicks(targets);
  }
  const picked = targets.flatMap(target => offered.find(each => each.target === target) ?? []);
  const onToggle = (target: string) => {
    setPicks(targets.includes(target) ? targets.filter(each => each !== target) : [...targets, target]);
  };
  return { picked, onToggle };
}
