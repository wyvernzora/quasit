import { type Activation, listActivations } from "@quasit/api/internal";

import { via } from "../../api/client.js";
import { freshWorkspace } from "../../saved/workspace.js";

/** What was live before, with its number among all that was published and rolled back. */
export interface EarlierVersion extends Pick<Activation, "activatedAt" | "message"> {
  readonly version: string;
}

/** What has been live, from the newest on to this activation. */
async function activationsTo(activationId: string): Promise<Activation[]> {
  const read: Activation[] = [];
  let after: string | undefined;
  do {
    const { activations, next } = await listActivations(after === undefined ? {} : { after }, { via });
    read.push(...activations);
    after = next;
  } while (after !== undefined && !read.some(each => each.activationId === activationId));
  return read.slice(0, read.findIndex(each => each.activationId === activationId) + 1);
}

/** The version that an activation made live. The API gives the number of the live one alone, so it is counted from there. */
export async function readEarlier(activationId: string): Promise<EarlierVersion> {
  const { codeSeq, liveId } = (await freshWorkspace()).heads;
  const read = await activationsTo(activationId);
  const found = read.at(-1);
  const live = read.findIndex(each => each.activationId === liveId);
  if (!found || live < 0) {
    throw new Error("It is not among what was live before");
  }
  const since = read.slice(live, -1).filter(({ operation }) => operation !== "operation").length;
  return { ...found, version: String(BigInt(codeSeq) - BigInt(since)) };
}
