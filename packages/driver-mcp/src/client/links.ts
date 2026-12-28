import type { Credential } from "@quasit/connections";

import { mcpLink, type McpLink } from "./link.js";

interface SharedLink extends McpLink {
  calls: number;
  retired: boolean;
}

export interface SessionLinks {
  readonly live: Set<SharedLink>;
  current: SharedLink | undefined;
  closed: boolean;
}

export function closeLink(links: SessionLinks, link: SharedLink) {
  links.live.delete(link);
  return link.client.close().catch(() => undefined);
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

export function connectLink(links: SessionLinks, endpoint: URL, auth: Credential | undefined) {
  const link: SharedLink = {
    ...mcpLink(endpoint, auth, () => {
      retireLink(links, link);
    }),
    calls: 0,
    retired: false,
  };
  link.ready.catch(() => {
    retireLink(links, link);
  });
  links.live.add(link);
  links.current = link;
  return link;
}
