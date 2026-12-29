import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applySchema } from "../../src/store/schema.js";
import { postgresSecretStore, type StoredSecret, type StoredSecrets } from "../../src/store/secrets/store.js";
import { keysOf, secretStoreContract } from "../../../../test/contracts/secret-store.js";
import { openPool, withPostgres } from "../support/store/database.js";
import { sealedSecretStore } from "../../src/sealing/secret-store.js";
import { fakeKey } from "../support/fake-key.js";

const key = fakeKey(1);
const value = "Bearer made-up-value-7f3c";
const updatedAt = 1;

/** Strings by name in the order they were first set, which `rows` shows and lets a test change. */
function memory() {
  const rows = new Map<string, string>();
  const stored: StoredSecrets = {
    list: () => Promise.resolve([...rows].map(([name, value]): StoredSecret => ({ name, value, updatedAt }))),
    set: (name, value) => {
      rows.set(name, value);
      return Promise.resolve();
    },
    delete: name => {
      rows.delete(name);
      return Promise.resolve();
    },
  };
  return { rows, stored };
}

withPostgres("sealedSecretStore on a Postgres server", url => {
  let pool: ReturnType<typeof openPool>;
  beforeAll(async () => {
    pool = openPool(url());
    await applySchema(pool);
  });
  afterAll(() => pool.end());

  secretStoreContract(async () => {
    await pool.query("TRUNCATE quasit_secrets");
    let clock = 1_000_000;
    const stored = postgresSecretStore(pool, () => clock);
    return {
      store: sealedSecretStore(stored, key),
      advance(ms) {
        clock += ms;
      },
      now: () => clock,
    };
  });
});

describe("a sealed secret", () => {
  it("is stored as a JWE under the key's name, with its own name and no value in the clear", async () => {
    const { rows, stored } = memory();
    await sealedSecretStore(stored, key).set("token", value);
    const jwe = JSON.parse(rows.get("token") ?? "") as Record<string, string>;
    const part = (name: string) => Buffer.from(jwe[name] ?? "", "base64url").toString("latin1");
    expect(part("protected")).toBe('{"alg":"A256KW","enc":"A256GCM","kid":"secrets"}');
    expect(part("aad")).toBe("token");
    expect(part("ciphertext")).toHaveLength(value.length);
    expect(Object.keys(jwe).map(part).join() + JSON.stringify(jwe)).not.toContain("made-up");
  });

  it("does not open once moved under another name", async () => {
    const { rows, stored } = memory();
    const store = sealedSecretStore(stored, key);
    await store.set("other", "made-up-other");
    await store.set("token", value);
    rows.set("other", rows.get("token") ?? "");
    const listed = await store.list();
    expect(listed).toEqual([
      { name: "other", updatedAt, unreadable: true },
      { name: "token", updatedAt },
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

  it("does not open when cut short", async () => {
    const { rows, stored } = memory();
    const store = sealedSecretStore(stored, key);
    await store.set("token", value);
    rows.set("token", rows.get("token")?.slice(0, 10) ?? "");
    expect(await store.list()).toEqual([{ name: "token", updatedAt, unreadable: true }]);
  });

  it("lists as unreadable under another key, and reads again once set anew", async () => {
    const { stored } = memory();
    await sealedSecretStore(stored, key).set("kept", "made-up-kept");
    await sealedSecretStore(stored, key).set("token", value);
    const other = sealedSecretStore(stored, fakeKey(2));
    expect(await other.list()).toEqual([
      { name: "kept", updatedAt, unreadable: true },
      { name: "token", updatedAt, unreadable: true },
    ]);
    await other.set("token", "made-up-again");
    const listed = await other.list();
    expect(keysOf(listed)).toEqual([
      ["name", "unreadable", "updatedAt"],
      ["name", "updatedAt"],
    ]);
    expect(JSON.stringify(listed)).not.toContain("made-up");
    // One that does not open gives no value, and each other its own.
    expect(await other.values()).toEqual(
      new Map([
        ["kept", undefined],
        ["token", "made-up-again"],
      ]),
    );
  });

  it("is refused a key that is not 32 bytes, and keeps its own copy of one that is", async () => {
    const { stored } = memory();
    expect(() => sealedSecretStore(stored, Buffer.alloc(16))).toThrow("The secret key is not 32 bytes");
    const passed = Buffer.from(key);
    const store = sealedSecretStore(stored, passed);
    passed.fill(0);
    await store.set("token", value);
    expect(await sealedSecretStore(stored, key).values()).toEqual(new Map([["token", value]]));
  });
});
