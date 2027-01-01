import { type LiveSettings, readLiveSettings } from "@quasit/api/internal";

import { via } from "../api/client.js";

import { followed } from "./followed.js";

const keyFor = (liveId: string, isUnread: boolean, unbuilt: readonly string[]) =>
  JSON.stringify([liveId, isUnread, unbuilt]);

/** The live settings, read again when others are live or the server has other connections ready for use. */
export const settings = followed<LiveSettings>({
  keyOf: ({ heads, connections }) => keyFor(heads.liveId, connections.isUnread, connections.unbuilt),
  read: async () => {
    const value = await readLiveSettings({ via });
    const { heads, installation } = value;
    const unbuilt = installation.unbuilt.map(({ connectionId }) => connectionId);
    return { heads, key: keyFor(heads.liveId, installation.isUnread, unbuilt), value };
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
