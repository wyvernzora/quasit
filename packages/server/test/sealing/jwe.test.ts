import { FlattenedEncrypt, type FlattenedJWE } from "jose";
import { expect, it } from "vitest";

import { keyNameOf, seal, unseal } from "../../src/sealing/jwe.js";
import { fakeKey } from "../support/fake-key.js";

const key = fakeKey(1);
const own = { name: "fake", key };
const ours = { alg: "A256KW", enc: "A256GCM", kid: "fake" };
const context = "place é";
const text = '{"sentinel":"é 😀"}';
const unreadable = { refused: "unreadable" };

const open = (sealed: string, at = context) => unseal(name => (name === "fake" ? key : undefined), at, sealed);
const parts = (sealed: string) => JSON.parse(sealed) as Record<string, string>;
const bytes = (part = "") => Buffer.from(part, "base64url");

/** Seal as `seal` does, with these headers. */
const forged = () => new FlattenedEncrypt(Buffer.from(text)).setAdditionalAuthenticatedData(Buffer.from(context));

it("writes a Flattened JWE of its algorithms, the key's name and the context, and nothing of the text", async () => {
  const sealed = await seal(own, context, text);
  const jwe = parts(sealed);
  expect(Object.keys(jwe).sort()).toEqual(["aad", "ciphertext", "encrypted_key", "iv", "protected", "tag"]);
  expect(bytes(jwe.protected).toString()).toBe('{"alg":"A256KW","enc":"A256GCM","kid":"fake"}');
  expect(bytes(jwe.aad).toString()).toBe(context);
  expect(bytes(jwe.ciphertext).toString("latin1")).not.toContain("sentinel");
  expect(keyNameOf(sealed)).toBe("fake");
});

it.each([text, "", "﻿mark", "\0"])("opens %j as it was", async value => {
  expect(await open(await seal(own, context, value))).toEqual({ text: value });
  expect(await open(await seal(own, "", value), "")).toEqual({ text: value });
});

it("has a new content key and nonce each time", async () => {
  const one = parts(await seal(own, context, text));
  const other = parts(await seal(own, context, text));
  for (const member of ["encrypted_key", "iv", "ciphertext", "tag"]) {
    expect(other[member]).not.toBe(one[member]);
  }
});

it("opens for no other context, whichever one it says it has", async () => {
  const sealed = await seal(own, context, text);
  expect(await open(sealed, "elsewhere")).toEqual(unreadable);
  const moved = JSON.stringify({ ...parts(sealed), aad: Buffer.from("elsewhere").toString("base64url") });
  expect(await open(moved, "elsewhere")).toEqual(unreadable);
  expect(await open(await seal(own, "", text))).toEqual(unreadable);
});

it("throws what is not the library's refusal of a JWE", async () => {
  await expect(unseal(() => Buffer.alloc(16), context, await seal(own, context, text))).rejects.toThrow(TypeError);
});

it("says when there is no key of its name, and does not open with another key", async () => {
  expect(await unseal(() => undefined, context, await seal(own, context, text))).toEqual({ refused: "key_missing" });
  expect(await unseal(() => fakeKey(2), context, await seal(own, context, text))).toEqual(unreadable);
});

it("does not open with any part changed, cut short or left out", async () => {
  // Of 1 byte, so that the last character of the ciphertext has bits that decoding ignores.
  const sealed = parts(await seal(own, context, "1"));
  for (const [member, part] of Object.entries(sealed)) {
    const opened = async (changed?: string) =>
      (await open(JSON.stringify({ ...sealed, [member]: changed }))).text ?? "refused";
    expect(await opened()).toBe("refused");
    for (let index = 0; index < part.length; index += 1) {
      expect(await opened(part.slice(0, index))).toBe("refused");
      for (const other of ["A", "B", "+", "é"].filter(character => character !== part[index])) {
        const changed = part.slice(0, index) + other + part.slice(index + 1);
        // The library takes any spelling of the same bytes, except of what the tag covers as text.
        const same = /^[\w-]+$/.test(changed) && bytes(changed).equals(bytes(part)) && !/protected|aad/.test(member);
        expect(await opened(changed)).toBe(same ? "1" : "refused");
      }
    }
  }
});

it.each(["", "null", "1", "[]", "{}", '"a.b.c"', '{"protected":1}', "plain text"])(
  "does not open %j, which was never sealed",
  async value => {
    expect(await open(value)).toEqual(unreadable);
  },
);

it("opens what the library seals with the same headers", async () => {
  expect(await open(JSON.stringify(await forged().setProtectedHeader(ours).encrypt(key)))).toEqual({ text });
});

it.each<[string, () => Promise<FlattenedJWE>]>([
  [
    "another key algorithm",
    () =>
      forged()
        .setProtectedHeader({ ...ours, alg: "dir" })
        .encrypt(key),
  ],
  [
    "another content algorithm",
    () =>
      forged()
        .setProtectedHeader({ ...ours, enc: "A128GCM" })
        .encrypt(key),
  ],
  [
    "compression",
    () =>
      forged()
        .setProtectedHeader({ ...ours, zip: "DEF" })
        .encrypt(key),
  ],
  [
    "another member",
    () =>
      forged()
        .setProtectedHeader({ ...ours, typ: "JWT" })
        .encrypt(key),
  ],
  ["no key name", () => forged().setProtectedHeader({ alg: ours.alg, enc: ours.enc }).encrypt(key)],
  [
    "a key name of another type",
    () =>
      forged()
        .setProtectedHeader({ ...ours, kid: 1 as never })
        .encrypt(key),
  ],
  ["an unprotected member", () => forged().setProtectedHeader(ours).setUnprotectedHeader({ typ: "a" }).encrypt(key)],
  [
    "a shared unprotected member",
    () => forged().setProtectedHeader(ours).setSharedUnprotectedHeader({ typ: "a" }).encrypt(key),
  ],
])("does not open one whose header has %s", async (_, jwe) => {
  expect(await unseal(() => key, context, JSON.stringify(await jwe()))).toEqual(unreadable);
});
