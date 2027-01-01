import { useState } from "react";

import type { Offered } from "./offered.js";

const isOn = (offered: readonly Offered[], id: string) =>
  offered.some(each => each.id === id && each.off === undefined);

/** The `ids` picked that can still be granted: the same list while all can. */
export function stillPicked(ids: readonly string[], offered: readonly Offered[]) {
  return ids.every(id => isOn(offered, id)) ? ids : ids.filter(id => isOn(offered, id));
}

/** What was picked, in that order, of what is `offered`: what goes off is dropped, and not picked when it is back. */
export function usePicks(offered: readonly Offered[]) {
  const [picks, setPicks] = useState<readonly string[]>([]);
  const ids = stillPicked(picks, offered);
  if (ids !== picks) {
    setPicks(ids);
  }
  const picked = ids.flatMap(id => offered.find(each => each.id === id) ?? []);
  const onToggle = (id: string) => {
    setPicks(ids.includes(id) ? ids.filter(each => each !== id) : [...ids, id]);
  };
  return { picked, onToggle };
}
