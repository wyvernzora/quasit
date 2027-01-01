import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { onTestFinished } from "vitest";

import { savedListener } from "../../src/api/listener.js";
import type { SavedApi } from "../../src/api/saved/app.js";
import { tokenAdmission } from "../../src/api/token/check.js";
import { tokenSettings } from "../../src/api/token/settings.js";

import { call } from "./api-workspace.js";

const kid = "k1";
/** As the claims of a token tell the time. */
export const now = () => Math.floor(Date.now() / 1000);

/** A proxy with keys of its own on loopback, and the variables of a server that is behind it. */
export async function proxy() {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const key = { ...(await exportJWK(publicKey)), kid, alg: "ES256", use: "sig" };
  const present = { hasKeys: true };
  const server = createServer((_, response) => {
    response.writeHead(present.hasKeys ? 200 : 500).end(JSON.stringify({ keys: [key] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const names = { iss: "quasit.example", aud: "quasit.example" };
  /** A token for this person as the proxy signs it, but for the claims and the key that are given. */
  const tokenOf = (sub: string, claims: Readonly<Record<string, unknown>> = {}, signer = privateKey) =>
    new SignJWT({ ...names, sub, iat: now(), exp: now() + 300, ...claims })
      .setProtectedHeader({ alg: "ES256", kid })
      .sign(signer);
  return {
    ...{ present, publicKey, kid, tokenOf },
    env: {
      QUASIT_JWT_JWKS_URL: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/keys`,
      QUASIT_JWT_ISSUER: names.iss,
      QUASIT_JWT_AUDIENCE: names.aud,
    },
  };
}

export const withToken = (token: string) => ({ "X-Pomerium-Jwt-Assertion": token });

/** A listener that serves this behind a proxy of its own, and what its log has by now. */
export async function behindProxy(api: SavedApi) {
  const { env, ...front } = await proxy();
  const log: object[] = [];
  const settings = tokenSettings(env);
  const listener = savedListener(0, Promise.resolve(api), settings && tokenAdmission(settings, line => log.push(line)));
  await listener.listen();
  onTestFinished(() => listener.close());
  const ask = (headers: Record<string, string | string[]>, path = "/who") =>
    call(listener.port ?? 0, "GET", path, undefined, { Host: "quasit.example", ...headers });
  return { ...front, ask, log, listener };
}
