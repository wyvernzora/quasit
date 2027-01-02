import { type LiveSettings as ReadSettings, readLiveSettings, type SavedWorkspace } from "@quasit/api/internal";

import { via } from "../api/client.js";

import { followed } from "./followed.js";
import { setNameOf } from "./sets.js";

/** A workflow with the name of its set, null for the default set, in which is also what names a set that is gone. */
type NamedWorkflow = ReadSettings["workflows"][number] & { readonly set: string | null };

export type LiveSettings = Omit<ReadSettings, "workflows"> & { readonly workflows: NamedWorkflow[] };

const keyFor = ({ heads }: SavedWorkspace, liveId: string, isUnread: boolean, unbuilt: readonly string[]) =>
  JSON.stringify([liveId, heads.labelSeq, isUnread, unbuilt]);

/**
 * The live settings, read again when others are live, something has another name or the server has other connections
 * ready for use.
 */
export const settings = followed<LiveSettings>({
  keyOf: now => keyFor(now, now.heads.liveId, now.connections.isUnread, now.connections.unbuilt),
  read: async now => {
    const read = await readLiveSettings({ via });
    const { heads, installation } = read;
    const workflows = read.workflows.map(workflow => {
      const set = setNameOf(workflow.setId, now);
      return { ...workflow, set, setId: set === null ? null : workflow.setId };
    });
    const unbuilt = installation.unbuilt.map(({ connectionId }) => connectionId);
    return { heads, key: keyFor(now, heads.liveId, installation.isUnread, unbuilt), value: { ...read, workflows } };
  },
});

/** The connection of an address, which has its ID or its name. */
export function connectionAt(
  address: string,
  { connections }: Pick<LiveSettings, "connections">,
): LiveSettings["connections"][number] | undefined {
  return (
    connections.find(({ connectionId }) => connectionId === address) ?? connections.find(({ name }) => name === address)
  );
}
