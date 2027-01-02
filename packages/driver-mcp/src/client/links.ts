import type { McpLink } from "./link.js";

export interface SharedLink extends McpLink {
  calls: number;
  /** Whether its handshake is done, be it that whoever began it left meanwhile. */
  isOpen: boolean;
  retired: boolean;
  /** Whether the host refused its handshake, or the call that began it gave it up. */
  isRefused: boolean;
}

export interface SessionLinks {
  readonly live: Set<SharedLink>;
  current: SharedLink | undefined;
  closed: boolean;
  /** Whether a host lets each message go out. */
  readonly isGuarded: boolean;
}

export type Connect = (onClose: () => void, onRefusal: () => void) => McpLink;

/** It stays among the live ones until it has closed, so the close of the session waits for it too. */
async function closeLink(links: SessionLinks, link: SharedLink) {
  await link.close();
  links.live.delete(link);
}

export async function closeLinks(links: SessionLinks) {
  links.closed = true;
  links.current = undefined;
  await Promise.all(Array.from(links.live, link => closeLink(links, link)));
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

/**
 * End a handshake whose call has ended, since the host lets nothing more go out that this call began. A call that waits
 * for it connects again.
 */
export function abandonLink(links: SessionLinks, link: SharedLink) {
  link.isRefused = true;
  retireLink(links, link);
  void closeLink(links, link);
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
    isOpen: false,
    retired: false,
    isRefused: false,
  };
  link.ready.then(
    () => {
      link.isOpen = true;
    },
    () => {
      retireLink(links, link);
    },
  );
  links.live.add(link);
  links.current = link;
  return link;
}
