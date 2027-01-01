import { decodeJwt, exportSPKI, generateKeyPair, SignJWT, UnsecuredJWT } from "jose";
import { expect, it } from "vitest";

import type { SavedApi } from "../../../src/api/saved/app.js";
import { behindProxy, now, withToken } from "../../support/proxy.js";

/** Answers with whom it was told that a request is from. */
const mirror: SavedApi = { fetch: (_, principal) => Response.json({ principal }) };

const claims = "ERR_JWT_CLAIM_VALIDATION_FAILED";
const notAllowed = "ERR_JOSE_ALG_NOT_ALLOWED";

interface Refused {
  readonly name: string;
  readonly headers?: Record<string, string | string[]>;
  readonly path?: string;
  /** What the log is told of it, unless that is as for the one before. */
  readonly reason?: object;
}

/** Each request that a listener behind this proxy has to refuse. */
async function unauthenticated({ tokenOf, publicKey, kid }: Awaited<ReturnType<typeof behindProxy>>) {
  const good = await tokenOf("ann");
  const payload = decodeJwt(good);
  const signed = async (given: Readonly<Record<string, unknown>>) => withToken(await tokenOf("ann", given));
  const secret = Buffer.from(await exportSPKI(publicKey));
  const confused = await new SignJWT(payload).setProtectedHeader({ alg: "HS256", kid }).sign(secret);
  const forged = await tokenOf("ann", {}, (await generateKeyPair("ES256")).privateKey);
  const forgery = { code: "ERR_JWS_SIGNATURE_VERIFICATION_FAILED" };
  const twice = { "X-Pomerium-Jwt-Assertion": [good, good] };
  return [
    { name: "no header", reason: { code: "token_missing" } },
    { name: "a token in another header", headers: { Authorization: `Bearer ${good}` } },
    { name: "the page", path: "/ui/" },
    { name: "an operation", path: "/v2/workspace" },
    { name: "two headers", headers: twice, reason: { code: "token_repeated" } },
    { name: "another key", headers: withToken(forged), reason: forgery },
    { name: "no signature", headers: withToken(new UnsecuredJWT(payload).encode()), reason: { code: notAllowed } },
    { name: "the public key as a secret", headers: withToken(confused) },
    { name: "another issuer", headers: await signed({ iss: "other" }), reason: { code: claims, claim: "iss" } },
    { name: "another audience", headers: await signed({ aud: "other" }), reason: { code: claims, claim: "aud" } },
    { name: "over", headers: await signed({ exp: now() - 45 }), reason: { code: "ERR_JWT_EXPIRED", claim: "exp" } },
    { name: "never over", headers: await signed({ exp: undefined }), reason: { code: claims, claim: "exp" } },
    { name: "nobody", headers: await signed({ sub: undefined }), reason: { code: claims, claim: "sub" } },
    { name: "a name that is no text", headers: await signed({ sub: "ann\0" }) },
    { name: "a name that is too long", headers: await signed({ sub: "a".repeat(256) }) },
    { name: "the name of the server itself", headers: await signed({ sub: "local" }) },
  ] as Refused[];
}

it("lets in by one valid token alone, says to nobody else why not, and tells the log of each reason once", async () => {
  const front = await behindProxy(mirror);
  const { ask, log, listener, tokenOf } = front;
  const good = withToken(await tokenOf("ann"));
  const before = await ask(good);
  const refused = await unauthenticated(front);
  for (const { name, headers = {}, path } of refused) {
    const { status, text } = await ask(headers, path);
    expect([name, status, text]).toEqual([name, 401, '{"code":"unauthenticated"}']);
  }
  expect(before).toMatchObject({ status: 503, json: { code: "unavailable" } });
  listener.open();
  expect(await ask(good)).toMatchObject({ status: 200, json: { principal: "ann" } });
  expect(await ask(withToken(await tokenOf("ann", { exp: now() - 15 })))).toMatchObject({ status: 200 });
  expect((await ask(good, "/ui/")).text).toContain('<div id="root">');
  const last = refused.at(-1);
  expect((await ask(last?.headers ?? {})).status, "again, after one was let in").toBe(401);
  const reasons = [...refused.flatMap(({ reason }) => reason ?? []), { code: claims, claim: "sub" }];
  expect(log).toEqual(reasons.map(reason => ({ level: "warn", msg: "token refused", ...reason })));
});

it("answers 503 while the keys cannot be had, and lets in once they can", async () => {
  const { ask, log, listener, present, tokenOf } = await behindProxy(mirror);
  listener.open();
  present.hasKeys = false;
  const good = withToken(await tokenOf("ann"));
  for (const again of [1, 2]) {
    expect([again, await ask(good)]).toMatchObject([again, { status: 503, text: '{"code":"unavailable"}' }]);
  }
  present.hasKeys = true;
  expect(await ask(good)).toMatchObject({ status: 200, json: { principal: "ann" } });
  expect(log).toEqual([
    { level: "error", msg: "token keys unavailable", error: "The keys could not be read (ERR_JOSE_GENERIC)" },
    { level: "info", msg: "token keys available" },
  ]);
});
