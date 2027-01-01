import type { RunSelectors } from "../../../dist/durable/admission/selectors.js";
import { sealSavedRun, selectorsOpener } from "../../../dist/durable/frames/saved-run/argument.js";
import type { SavedRunBody } from "../../../dist/durable/frames/saved-run/body.js";
import type { KeyRing } from "../../../dist/durable/key-ring.js";
import { builtRing } from "../durable/built-ring.ts";

import { liveBody, testBody } from "./made-up-selectors.ts";

/** An argument with these selectors, whose other members are made up. */
function bodyOf(selectors: RunSelectors): SavedRunBody {
  const { basis } = selectors;
  if (basis.kind === "live") {
    return { ...liveBody, selectors };
  }
  const given = { input: {}, test: { answers: [], modelGrants: [] } };
  return { ...testBody, selectors, ...(basis.case === null && given) };
}

export const sealSelectors = (id: string, selectors: RunSelectors, keys: KeyRing = builtRing) =>
  sealSavedRun(id, bodyOf(selectors), keys);

export const openSelectors = selectorsOpener(builtRing);
