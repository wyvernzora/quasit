import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { vi, onTestFinished } from "vitest";

import { openInferenceDriver } from "../../../src/driver/create.js";
import type { SessionRuntime } from "../../../src/driver/runtime.js";

import { intercept } from "./provider.js";

export const config = { model: "openai-codex/gpt-6-astra", reasoningEffort: "low" } as const;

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

/** Use a new Pi instance and intercept every provider request, including refresh. */
export async function withRuntime(
  store: ReturnType<typeof credentials>,
  run: (runtime: SessionRuntime, refresh: RefreshBarrier) => Promise<void>,
) {
  const requests: unknown[] = [];
  const refresh = Promise.withResolvers<undefined>();
  const resume = Promise.withResolvers<undefined>();
  vi.stubGlobal("WebSocket", undefined);
  vi.stubGlobal("fetch", intercept(requests, refresh.resolve, resume.promise));
  try {
    const runtime = await openInferenceDriver({ models: [config.model], authPath: store.authPath });
    try {
      await run(runtime, {
        started: refresh.promise,
        release: () => {
          resume.resolve(undefined);
        },
      });
    } finally {
      resume.resolve(undefined);
      await runtime.close();
    }
  } finally {
    vi.unstubAllGlobals();
  }
  return requests;
}
