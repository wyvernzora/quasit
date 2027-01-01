import { setTimeout as sleep } from "node:timers/promises";

import { DBOS } from "@dbos-inc/dbos-sdk";

import type { RunBody } from "../../../dist/durable/workflow.js";
import { type AdmittedSelection, requireAdmitted, suppliedArgument } from "../../../dist/saved/read/argument.js";
import { openSelectors } from "../saved/sealed-selectors.ts";

import { isHeld, record } from "./recorded.ts";

/** What is kept in the clear of a run of this process, for which the server has no table yet. */
export const admissions = new Map<string, AdmittedSelection>();

/** The runs that were proven to be what was admitted, with the digest of what each was given, in order. */
export const proven: { readonly id: string; readonly digest: string }[] = [];

async function requireProven(id: string, input: string) {
  const argument = await suppliedArgument(id, [input], openSelectors);
  const admitted = admissions.get(id);
  if (!admitted) {
    throw new Error("Nothing was admitted under this ID");
  }
  requireAdmitted(argument, admitted);
  proven.push({ id, digest: argument.digest });
}

/**
 * A body that first proves what it was given, and then records two steps. It takes the second once the run is not held,
 * and leaves it to the next launch if the library closes before.
 */
export const admittedBody =
  (database: string): RunBody =>
  async (id, input, closing, { park }) => {
    await requireProven(id, input);
    await DBOS.runStep(() => record(database, id, "first").then(() => 1), { name: "first" });
    while (await isHeld(database, id)) {
      if (closing.aborted) {
        return park();
      }
      await sleep(20);
    }
    await DBOS.runStep(() => record(database, id, "second").then(() => 2), { name: "second" });
    return "done";
  };
