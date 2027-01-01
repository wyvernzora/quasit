import type { McpLink } from "./link.js";

interface SharedLink extends McpLink {
  calls: number;
  retired: boolean;
  /** Whether the host refused its handshake. */
  isRefused: boolean;
}

export interface SessionLinks {
  readonly live: Set<SharedLink>;
  current: SharedLink | undefined;
  closed: boolean;
}

export type Connect = (onClose: () => void, onRefusal: () => void) => McpLink;

/** It stays among the live ones until it has closed, so the close of the session waits for it too. */
export async function closeLink(links: SessionLinks, link: SharedLink) {
  await link.close();
  links.live.delete(link);
}

export function retireLink(links: SessionLinks, link: SharedLink) {
  if (link.retired) {
    return;
  }
  if (links.current === link) {
    links.current = undefined;
  }
  link.retired = true;
  if (link.calls === 0) {
    void closeLink(links, link);
  }
}

export function releaseLink(links: SessionLinks, link: SharedLink) {
  link.calls--;
  if (link.retired && link.calls === 0) {
    void closeLink(links, link);
  }
}

export function connectLink(links: SessionLinks, connect: Connect) {
  const link: SharedLink = {
    ...connect(
      () => {
        retireLink(links, link);
      },
      () => {
        link.isRefused = true;
      },
    ),
    calls: 0,
    retired: false,
    isRefused: false,
  };
  link.ready.catch(() => {
    retireLink(links, link);
  });
  links.live.add(link);
  links.current = link;
  return link;
}
