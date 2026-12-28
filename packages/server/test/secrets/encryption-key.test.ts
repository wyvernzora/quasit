import { randomBytes } from "node:crypto";

import { expect, test } from "vitest";

import { codes } from "@quasit/core";
import { openServer } from "@quasit/server";

import { serveCommand } from "../../src/serve/command.js";
import { echo, fakeInference, serverWorkspace } from "../support/server-workspace.js";

/** Nothing listens on port 1, so a key that passes start-up's check fails on the database instead. */
const unreachable = "postgres://made-up:made-up@127.0.0.1:1/made-up";
const refusal = "QUASIT_ENCRYPTION_KEY is not the base64 of exactly 32 bytes";

/** Why start-up on the unreachable database fails with this key text. */
async function startWith(encryptionKey: string | undefined, memory = false) {
  const workspace = await serverWorkspace(echo);
  const opening = openServer({
    workspace,
    env: memory ? {} : { DATABASE_URL: unreachable },
    ...(memory && { memory }),
    encryptionKey,
    inference: () => Promise.resolve(fakeInference().driver),
  });
  return opening.then(
    async server => {
      await server.close({ graceMs: 0 });
      return "started";
    },
    (error: unknown) => error,
  );
}

const valid = randomBytes(32).toString("base64");

test.each([
  ["no key", undefined],
  ["a key", valid],
])("start-up with %s passes the check and goes on to the database", async (_, key) => {
  expect(await startWith(key)).toMatchObject({ code: codes.unavailable, message: "Could not open the database" });
});

test.each([
  ["empty", ""],
  ["31 bytes", randomBytes(31).toString("base64")],
  ["33 bytes", randomBytes(33).toString("base64")],
  ["16 bytes", randomBytes(16).toString("base64")],
  ["unpadded", valid.slice(0, -1)],
  ["URL-safe", Buffer.alloc(32, 0xfb).toString("base64url") + "="],
  ["with a line break", valid + "\n"],
  ["with a leading space", " " + valid],
  ["with an inner space", valid.slice(0, 20) + " " + valid.slice(20)],
  ["with a character that is not base64", valid.slice(0, 10) + "!" + valid.slice(11)],
  ["with padding bits set", valid.slice(0, 42) + "B="],
  ["hexadecimal", randomBytes(32).toString("hex")],
  ["raw text of 32 characters", "made-up-key-of-32-characters-xx"],
])("a key that is %s fails start-up, naming the variable and not the text", async (_, key) => {
  const error = await startWith(key);
  expect(error).toMatchObject({ code: codes.invalid, message: refusal });
  // The empty text is in every text, and the others are long enough not to appear by chance.
  if (key) {
    expect(String((error as Error).stack)).not.toContain(key.trim());
  }
});

test("a server in memory neither needs nor reads the key", async () => {
  expect(await startWith("not a key", true)).toBe("started");
});

test("serve logs the refusal as a start-up failure and exits 1", async () => {
  const workspace = await serverWorkspace(echo);
  const lines: string[] = [];
  const code = await serveCommand(["serve", "--workspace", workspace], {
    env: { DATABASE_URL: unreachable },
    encryptionKey: "made-up-not-a-key",
    signals: { on: () => undefined, off: () => undefined },
    inference: () => Promise.resolve(fakeInference().driver),
    output: { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) },
  });
  expect(code).toBe(1);
  expect(lines.map(line => JSON.parse(line) as unknown)).toEqual([
    { level: "error", msg: "start-up failed", workspace, error: refusal },
  ]);
});
