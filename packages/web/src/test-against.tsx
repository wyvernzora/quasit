import { Chip } from "./chip.js";
import { useDraftState } from "./draft-store.js";
import { againstText } from "./test-outcome.js";

/** The test panel's chip for what a test runs against: on violet the draft while it has changes, else Published. */
export function TestAgainst({ commit }: { readonly commit: string | undefined }) {
  const changed = useDraftState().files.size > 0;
  return <Chip tone={changed ? "draft" : "mute"}>against {changed ? "the draft" : againstText(commit)}</Chip>;
}
