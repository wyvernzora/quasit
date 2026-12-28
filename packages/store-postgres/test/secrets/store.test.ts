import { randomBytes } from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { createPgConfig } from "@electric-sql/pglite/node-postgres";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { applySchema, postgresSecretStore } from "@quasit/store-postgres";

import { keysOf, secretStoreContract } from "../../../../test/contracts/secret-store.js";

let pglite: PGlite;
let client: Client;
const key = randomBytes(32);
const value = "Bearer made-up-value-7f3c";

beforeAll(async () => {
  pglite = await PGlite.create();
  client = new Client(createPgConfig(pglite));
  await client.connect();
  await applySchema(client);
});

afterAll(async () => {
  await client.end();
  await pglite.close();
});

beforeEach(async () => {
  await client.query("TRUNCATE quasit_secrets");
});

/** The stored rows, by name. */
async function rows() {
  const { rows } = await client.query("SELECT name, sealed FROM quasit_secrets ORDER BY name");
  return rows as { name: string; sealed: Buffer }[];
}

describe("postgresSecretStore on PGlite", () => {
  secretStoreContract(() => {
    let clock = 1_000_000;
    return {
      store: postgresSecretStore(client, key, () => clock),
      advance(ms) {
        clock += ms;
      },
      now: () => clock,
    };
  });
});

describe("a sealed secret", () => {
  it("is stored as a 12-byte nonce, the ciphertext and a 16-byte tag, with no value in the clear", async () => {
    await postgresSecretStore(client, key).set("token", value);
    const [row] = await rows();
    expect(row?.sealed.length).toBe(12 + Buffer.byteLength(value) + 16);
    expect(row?.sealed.includes(Buffer.from(value))).toBe(false);
    expect(row?.sealed.includes(Buffer.from("made-up"))).toBe(false);
  });

  it("is sealed under a fresh nonce on every write, so two writes of one value differ", async () => {
    const store = postgresSecretStore(client, key);
    await store.set("token", value);
    const [first] = await rows();
    await store.set("token", value);
    const [second] = await rows();
    expect(second?.sealed.subarray(0, 12).equals(first?.sealed.subarray(0, 12) ?? Buffer.alloc(0))).toBe(false);
    expect(second?.sealed.equals(first?.sealed ?? Buffer.alloc(0))).toBe(false);
    expect(await store.values()).toEqual(new Map([["token", value]]));
  });

  it("does not open once moved under another name", async () => {
    const store = postgresSecretStore(client, key);
    await store.set("token", value);
    await store.set("other", "made-up-other");
    await client.query(
      "UPDATE quasit_secrets SET sealed = (SELECT sealed FROM quasit_secrets WHERE name = 'token') WHERE name = 'other'",
    );
    const listed = await store.list();
    expect(listed).toEqual([
      { name: "other", updatedAt: expect.any(Number) as number, unreadable: true },
      { name: "token", updatedAt: expect.any(Number) as number },
    ]);
    expect(keysOf(listed)).toEqual([
      ["name", "unreadable", "updatedAt"],
      ["name", "updatedAt"],
    ]);
    expect(await store.values()).toEqual(
      new Map([
        ["other", undefined],
        ["token", value],
      ]),
    );
  });

  it.each([
    ["the nonce", 0],
    ["the ciphertext", 12],
    ["the tag", -1],
  ])("does not open with one bit of %s flipped", async (_, at) => {
    const store = postgresSecretStore(client, key);
    await store.set("token", value);
    const [row] = await rows();
    const sealed = Buffer.from(row?.sealed ?? []);
    const index = at < 0 ? sealed.length + at : at;
    sealed[index] = (sealed[index] ?? 0) ^ 1;
    await client.query("UPDATE quasit_secrets SET sealed = $1 WHERE name = 'token'", [sealed]);
    expect(await store.list()).toEqual([{ name: "token", updatedAt: expect.any(Number) as number, unreadable: true }]);
  });

  it("does not open when cut shorter than a tag", async () => {
    const store = postgresSecretStore(client, key);
    await store.set("token", value);
    await client.query("UPDATE quasit_secrets SET sealed = substring(sealed from 1 for 10) WHERE name = 'token'");
    expect(await store.list()).toMatchObject([{ name: "token", unreadable: true }]);
  });

  it("lists as unreadable under another key, and reads again once set anew", async () => {
    await postgresSecretStore(client, key).set("token", value);
    await postgresSecretStore(client, key).set("kept", "made-up-kept");
    const other = postgresSecretStore(client, randomBytes(32));
    expect(await other.list()).toEqual([
      { name: "kept", updatedAt: expect.any(Number) as number, unreadable: true },
      { name: "token", updatedAt: expect.any(Number) as number, unreadable: true },
    ]);
    await other.set("token", "made-up-again");
    const listed = await other.list();
    expect(keysOf(listed)).toEqual([
      ["name", "unreadable", "updatedAt"],
      ["name", "updatedAt"],
    ]);
    expect(JSON.stringify(listed)).not.toContain("made-up");
    expect((await other.values()).get("token")).toBe("made-up-again");
  });

  it("gives no value for one that does not open, and each other value", async () => {
    await postgresSecretStore(client, key).set("token", value);
    const other = postgresSecretStore(client, randomBytes(32));
    await other.set("kept", "made-up-kept");
    expect(await other.values()).toEqual(
      new Map([
        ["kept", "made-up-kept"],
        ["token", undefined],
      ]),
    );
  });

  it("is refused a key that is not 32 bytes", () => {
    expect(() => postgresSecretStore(client, randomBytes(16))).toThrow("The secret key is not 32 bytes");
  });
});
