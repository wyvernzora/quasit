import * as api from "@quasit/api";
import { caseText, parseCase, recordedCase } from "@quasit/catalog/case";

import { describe, type Files, type RunAnswer, via } from "../../../api/client.js";
import { isConflict } from "../../../draft/server.js";
import { draftState, writeFiles } from "../../../draft/store.js";
import { writeFailure } from "../../../draft/words.js";

import { caseFiles } from "./names.js";
import { type SaveableTest, savedText } from "./offer.js";

/** A test to save, by what its case is to be called. */
export interface NamedTest extends SaveableTest {
  readonly name: string;
}

/** What came of a save: what the toast says, or why nothing was saved, `faults` by the number of the test. */
export type Saved =
  { readonly news: string } | { readonly refusal: string } | { readonly faults: ReadonlyMap<number, string> };

const refusals = {
  waiting: "Another change is not stored yet. Save again once it is.",
  changed: "The draft was changed elsewhere, and no case was saved. Save again.",
} as const;

/** The text of the case that replays a run, checked as whoever reads it does, or why there is none. */
function textOf(name: string, answer: RunAnswer) {
  const recorded = recordedCase(answer, () => undefined);
  if ("fault" in recorded) {
    return recorded;
  }
  const text = caseText({ ...recorded.case, name });
  const checked = parseCase(text);
  return "fault" in checked ? { fault: "The case breaks the rule of a case: " + checked.fault } : { text };
}

/** Write a case for each of `tests` into the draft at once, or none of them, never over a case of the task at `path`. */
export async function saveCases(path: string, tests: readonly NamedTest[]): Promise<Saved> {
  const made = tests.map(({ n, name, answer }) => ({ n, name, ...textOf(name, answer) }));
  const faults = new Map(made.flatMap(each => ("fault" in each ? [[each.n, each.fault]] : [])));
  if (faults.size > 0) {
    return { faults };
  }
  const { base } = draftState();
  let published: Files;
  try {
    published = (await api.readWorkspaceFiles({}, { via })).files;
  } catch (error) {
    return { refusal: "The files could not be read: " + describe(error) };
  }
  if (draftState().saving) {
    return { refusal: refusals.waiting };
  }
  // The files read may be of the commit before, without a case the new one has.
  if (draftState().base !== base) {
    return { refusal: refusals.changed };
  }
  const written = made.flatMap(each => ("text" in each ? [each] : []));
  return write(path + "/cases/", written, published);
}

/** Write the cases' texts under `directory`, each to a file the working state does not have. */
async function write(
  directory: string,
  cases: readonly { readonly name: string; readonly text: string }[],
  published: Files,
): Promise<Saved> {
  const { files: draft } = draftState();
  const taken = (file: string) => {
    const at = directory + file;
    return draft.has(at) ? draft.get(at) !== null : Object.hasOwn(published, at);
  };
  const files = caseFiles(
    cases.map(({ name }) => name),
    taken,
  );
  try {
    await writeFiles(new Map(cases.map(({ text }, index) => [directory + (files[index] ?? ""), text])));
  } catch (error) {
    return { refusal: isConflict(error) ? refusals.changed : writeFailure(error) };
  }
  return { news: savedText(cases.length) };
}
