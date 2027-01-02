import type { HttpBindings } from "@hono/node-server";
import type { Context } from "hono";
import { createRemoteJWKSet, errors, type JWTPayload, jwtVerify, type JWTVerifyGetKey } from "jose";

import { requirePrincipal } from "../../store/saved/receipts/request-id.js";
import type { LogEntry } from "../../server/log-sink.js";
import { type Admission, localPrincipal } from "../guard.js";

import { tokenLog } from "./log.js";
import type { TokenSettings } from "./settings.js";

const header = "x-pomerium-jwt-assertion";

/** Those of Pomerium, each with a public key, so that what checks a token cannot sign one. */
const algorithms = ["ES256", "ES384", "ES512", "RS256", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87"];

/** The most that OpenID Connect allows. An index of the reviews has the actor, and takes no entry above 2,704 bytes. */
const maxSubjectLength = 255;

class KeysUnavailable extends Error {}

/** Whom the token is about, if the stores take that as an actor and it is not the name of the server itself. */
function subjectOf(payload: JWTPayload) {
  const { sub } = payload;
  try {
    if (typeof sub === "string" && sub.length <= maxSubjectLength && sub !== localPrincipal) {
      requirePrincipal(sub);
      return sub;
    }
  } catch {
    // Refused below.
  }
  throw new errors.JWTClaimValidationFailed("The subject cannot be an actor", payload, "sub", "invalid");
}

/** The keys of the proxy, where a failure to have them is told from a token that none of them fits. */
function proxyKeys(url: URL, told: ReturnType<typeof tokenLog>): JWTVerifyGetKey {
  const keys = createRemoteJWKSet(url);
  return async (...asked) => {
    try {
      const key = await keys(...asked);
      told.keysRead();
      return key;
    } catch (error) {
      if (error instanceof errors.JWKSNoMatchingKey || error instanceof errors.JWKSMultipleMatchingKeys) {
        told.keysRead();
        throw error;
      }
      told.keysMissing(error);
      throw new KeysUnavailable();
    }
  };
}

/** The code of the library, and the claim that it was about. */
function reasonOf(error: unknown): [code: string, claim?: string] {
  if (error instanceof errors.JWTClaimValidationFailed || error instanceof errors.JWTExpired) {
    return [error.code, error.claim];
  }
  return [error instanceof errors.JOSEError ? error.code : "token_unusable"];
}

/** Lets in whoever the proxy names in a token that it signed for this server, and says to nobody else why not. */
export function tokenAdmission(settings: TokenSettings, log: (entry: LogEntry) => unknown): Admission {
  const { keysUrl, issuer, audience } = settings;
  const told = tokenLog(log);
  const keys = proxyKeys(keysUrl, told);
  const options = { algorithms, issuer, audience, requiredClaims: ["exp", "iat", "sub"], clockTolerance: 30 };
  return async (c: Context<{ Bindings: HttpBindings }>) => {
    const [token, ...others] = c.env.incoming.headersDistinct[header] ?? [];
    if (token === undefined || others.length > 0) {
      told.refused(token === undefined ? "token_missing" : "token_repeated");
      return { refused: "unauthenticated" };
    }
    try {
      const principal = subjectOf((await jwtVerify(token, keys, options)).payload);
      told.accepted();
      return { principal };
    } catch (error) {
      if (error instanceof KeysUnavailable) {
        return { refused: "unavailable" };
      }
      told.refused(...reasonOf(error));
      return { refused: "unauthenticated" };
    }
  };
}
