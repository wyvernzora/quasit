import { timingSafeEqual } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import { validText } from "../../failure.js";

import { keyedDigest } from "./keyed-digest.js";

/**
 * Who may send new commands, in which restore epoch and until when. One issued window allows any number of commands
 * until it expires, each under a nonce of its own. That is intended: a client that has read once can send several.
 */
export interface CommandWindow {
  /** As Postgres writes the workspace's `restore_epoch`. */
  readonly restoreEpoch: string;
  readonly principal: string;
  /** Epoch milliseconds of the database's clock. The window is open before this time and closed at it. */
  readonly expiresAt: number;
}

export interface WindowParts {
  readonly restoreEpoch: string;
  /** Still text, which Postgres reads as a bigint. */
  readonly expiresAt: string;
  readonly tag: string;
}

/** `1.<epoch>.<expiry>.<tag>`. No part can hold a dot, and each number has one way to write it. */
const windowForm = String.raw`1\.(0|[1-9]\d{0,18})\.([1-9]\d{0,15})\.([\w-]{43})`;
const windowRule = new RegExp(`^${windowForm}$`);
/** `<window>.<nonce>` */
const requestIdRule = new RegExp(String.raw`^${windowForm}\.[\w-]{1,128}$`);

/** The principal is under the tag only, so the window does not show it. */
function tagOf(key: Uint8Array, principal: string, { restoreEpoch, expiresAt }: Omit<WindowParts, "tag">) {
  return keyedDigest(key, ["quasit command window 1", restoreEpoch, principal, expiresAt]).toString("base64url");
}

export function requirePrincipal(principal: string) {
  validText(principal);
  if (!principal) {
    throw new QuasitError(codes.invalid, "A command needs a principal");
  }
}

/** The text of a window, which only the holder of the key can make. */
export function issueCommandWindow(key: Uint8Array, { restoreEpoch, principal, ...window }: CommandWindow) {
  requirePrincipal(principal);
  const expiresAt = String(window.expiresAt);
  const issued = ["1", restoreEpoch, expiresAt, tagOf(key, principal, { restoreEpoch, expiresAt })].join(".");
  if (!windowRule.test(issued)) {
    throw new QuasitError(codes.invalid, "The epoch or the expiry of a command window is not valid");
  }
  return issued;
}

/**
 * The ID of one command, as its client makes it. The nonce is 1 to 128 letters, digits, `_` and `-`, which is checked
 * when the command arrives. The client chooses a fresh one for each command, and a retry repeats the whole ID. The tag
 * does not cover the nonce.
 */
export const requestIdOf = (issuedWindow: string, nonce: string) => `${issuedWindow}.${nonce}`;

/** The window in an ID, not yet authenticated, or nothing for text that is no ID. */
export function parseRequestId(requestId: string): WindowParts | undefined {
  const [, restoreEpoch, expiresAt, tag] = requestIdRule.exec(requestId) ?? [];
  if (!restoreEpoch || !expiresAt || !tag) {
    return undefined;
  }
  return { restoreEpoch, expiresAt, tag };
}

/** Compares the tags as text, of which the rule fixes the length, so another spelling of the same bytes is refused. */
export function isAuthentic(key: Uint8Array, principal: string, parts: WindowParts) {
  return timingSafeEqual(Buffer.from(parts.tag), Buffer.from(tagOf(key, principal, parts)));
}
