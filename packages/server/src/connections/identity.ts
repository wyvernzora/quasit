import { createHash } from "node:crypto";

import type { Json, JsonObject } from "@quasit/core";

/** The member of an entry in which each driver keeps where the connection leads. */
const addressMembers: Readonly<Record<string, string>> = { http: "baseUrl", mcp: "url" };

const isText = (value: Json | undefined): value is string => typeof value === "string" && value !== "";

/** The header and the secret's name, both null without `auth`, or nothing when they are malformed. */
function credentialNames(auth: Json | undefined): readonly [string | null, string | null] | undefined {
  if (auth === undefined) {
    return [null, null];
  }
  if (typeof auth !== "object" || auth === null || Array.isArray(auth)) {
    return undefined;
  }
  const { header, secret } = auth;
  return isText(header) && isText(secret) ? [header, secret] : undefined;
}

/**
 * A fingerprint of where a connection leads and whose credential it sends: the SHA-256, in lowercase hexadecimal, of its
 * name, its driver, its URL as it is written, and the names of its header and its secret. The order of an entry's keys
 * does not count, and neither does the secret's value. Null for an entry that lacks any of these.
 */
export function connectionIdentity(name: string, { driver, auth, ...members }: JsonObject): string | null {
  const addressMember = isText(driver) ? addressMembers[driver] : undefined;
  const address = addressMember === undefined ? undefined : members[addressMember];
  const credential = credentialNames(auth);
  if (!isText(address) || !credential) {
    return null;
  }
  return createHash("sha256")
    .update(JSON.stringify([name, driver, address, ...credential]))
    .digest("hex");
}
