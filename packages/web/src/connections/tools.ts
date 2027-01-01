import { listTools, type ToolList } from "@quasit/api/internal";

import { describe, via } from "../api/client.js";
import { settings } from "../saved/settings.js";
import { createStore, type Read } from "../saved/store.js";

/** A tool of a connection, as the server of it tells it. */
export type ConnectionTool = ToolList["connections"][number]["tools"][number];

/** What was told last, or why that could not be read, and whether those that are not listed are still asked for. */
export interface ToolsRead extends Read<ToolList> {
  /** What was live when it was asked for. */
  readonly liveId?: string | undefined;
  readonly isAsking: boolean;
}

/** Before each time that the server is asked again, as it can use a connection only a moment after it was changed. */
const pausesMs = [500, 1_500, 4_000];

const { store, set } = createStore<ToolsRead>({ isAsking: false });
let askings = 0;
let latest = Promise.resolve();

export const tools = store;

const isKnown = ({ state }: ToolList["connections"][number]) => state !== "unknown";

async function ask(asking: number): Promise<void> {
  const liveId = settings.snapshot().value?.heads.liveId;
  for (const pause of [...pausesMs, undefined]) {
    const read: Read<ToolList> = await listTools({ via }).then(
      value => ({ value }),
      (error: unknown) => ({ error: describe(error) }),
    );
    // Somebody asked later, whose answers are newer.
    if (asking !== askings) {
      return latest;
    }
    const isOver = pause === undefined || read.error !== undefined || read.value?.connections.every(isKnown) === true;
    set({ ...read, liveId, isAsking: !isOver });
    if (isOver) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, pause));
  }
}

/** Ask for the tools of every connection, again while those of one are unknown. Settles once that is over. */
export function askTools(): Promise<void> {
  askings += 1;
  set({ ...store.snapshot(), isAsking: true });
  latest = ask(askings);
  return latest;
}
