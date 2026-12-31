import { SaveRefusal } from "../commands/refusal.js";
import type { FixtureEdit, ToolEdit } from "../commands/request.js";
import type { ProposedBinding } from "../link/target.js";

import type { Fixture } from "./authored.js";

/** A retained link is taken from the original as it is, so that the request cannot say where it leads. */
export function toolsOf(edits: readonly ToolEdit[], originals: readonly ProposedBinding[], pointer: string) {
  const links = new Map(originals.map(({ alias, link }) => [alias, link]));
  return edits.map(({ select, retain, ...pins }): ProposedBinding => {
    const link = select === undefined ? links.get(retain) : { select };
    if (!link) {
      throw new SaveRefusal("malformed", pointer);
    }
    return { ...pins, link };
  });
}

/** As `toolsOf`. A request gives the fixtures of a case once, so `originals` are those of the version that was seen. */
export const fixturesOf = (edits: readonly FixtureEdit[], originals: readonly Fixture[], pointer: string) =>
  edits.map(({ select, retain, ...answer }, index): Fixture => {
    const link = select === undefined ? originals[retain]?.link : { select };
    if (!link) {
      throw new SaveRefusal("malformed", `${pointer}/${String(index)}`);
    }
    return { ...answer, link };
  });
