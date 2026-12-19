import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { expect, onTestFinished } from "vitest";

import { connect, type Client } from "@quasit/client";

export const config = { worker: "general", model: "openai-codex/gpt-6-astra", reasoningEffort: "low" } as const;
const token = "private-worker";
const accountId = "private-account";
const claims = { "https://api.openai.com/auth": { chatgpt_account_id: accountId } };
export const access = (version: string) =>
  "private-access." + Buffer.from(JSON.stringify(claims)).toString("base64url") + "." + version;

export function credentials() {
  const root = mkdtempSync(join(tmpdir(), "quasit-codex-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const authPath = join(root, "auth.json");
  function save(version: string, expires = Date.now() + 3600000, refresh = "private-refresh") {
    const credential = { type: "oauth", accountId, access: access(version), refresh, expires };
    writeFileSync(authPath, JSON.stringify({ "openai-codex": credential }), { mode: 0o600 });
  }
  return { root, authPath, save };
}

interface RefreshBarrier {
  started: Promise<undefined>;
  release(): void;
}

/** Run the built CLI with empty home and environment, sharing only the auth file between starts. */
export async function withWorker(
  store: ReturnType<typeof credentials>,
  run: (client: Client, refresh: RefreshBarrier) => Promise<void>,
) {
  const child = fork(resolve("packages/worker/dist/main.js"), {
    cwd: store.root,
    execArgv: ["--import", new URL("./codex-provider.mjs", import.meta.url).href],
    env: {
      HOME: store.root,
      QUASIT_PORT: "0",
      QUASIT_TOKEN: token,
      QUASIT_MODELS: config.model,
      QUASIT_AUTH_PATH: store.authPath,
    },
    silent: true,
    timeout: 15000,
  });
  const closed = once(child, "close");
  const requests: unknown[] = [];
  let logs = "";
  const refresh = Promise.withResolvers<undefined>();
  child.on("message", (request: unknown) => {
    requests.push(request);
    if (request && typeof request === "object" && "grant" in request) refresh.resolve(undefined);
  });
  const ready = Promise.withResolvers<number>();
  child.stdout?.on("data", (data: Buffer) => {
    logs += data.toString();
    const port = /listening on port (\d+)/.exec(logs)?.[1];
    if (port) ready.resolve(Number(port));
  });
  child.stderr?.on("data", (data: Buffer) => {
    logs += data.toString();
  });
  child.once("exit", () => {
    ready.reject(new Error("Worker exited before startup"));
  });
  try {
    const client = await connect({ port: await ready.promise, token });
    try {
      await run(client, {
        started: refresh.promise,
        release() {
          child.send("resume");
        },
      });
    } finally {
      client.close();
    }
  } finally {
    child.kill("SIGTERM");
    expect(await closed).toEqual([0, null]);
    expect(logs).not.toContain("private-");
  }
  return requests;
}
