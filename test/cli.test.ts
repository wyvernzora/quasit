import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { expect, test } from "vitest";

import { codes, connect } from "@quasit/client";

test("the CLI restarts with the same provider credential and requires a trusted TLS identity", async () => {
  const root = mkdtempSync(join(tmpdir(), "quasit-tls-"));
  const cert = join(root, "cert.pem");
  const key = join(root, "key.pem");
  const auth = join(root, "auth.json");
  const fixture = JSON.stringify({ openai: { type: "api_key", key: "test-key-no-inference" } });
  const token = "test-worker-token";
  const model = "openai/gpt-4.1";
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-subj",
        "/CN=worker.test",
        "-days",
        "1",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "ignore" },
    );
    writeFileSync(auth, fixture, { mode: 0o600 });
    const ca = readFileSync(cert);
    for (let i = 0; i < 2; i++) {
      const child = spawn(process.execPath, [resolve("packages/worker/dist/main.js")], {
        cwd: root,
        env: {
          HOME: root,
          QUASIT_PORT: "0",
          ...(i === 1 && { QUASIT_METRICS_PORT: "0", QUASIT_METRICS_HOST: "127.0.0.1" }),
          QUASIT_TOKEN: token,
          QUASIT_MODELS: model,
          QUASIT_TLS_CERT: cert,
          QUASIT_TLS_KEY: key,
          QUASIT_AUTH_PATH: auth,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const stopped = once(child, "exit");
      try {
        const data: unknown[] = await once(child.stdout, "data", {
          signal: AbortSignal.timeout(5000),
        });
        const port = Number(/listening on port (\d+)/.exec(String(data[0]))?.[1]);
        expect(port).toBeGreaterThan(0);
        const metricsPort = /metrics port (\d+)/.exec(String(data[0]))?.[1];
        if (i === 0) expect(metricsPort).toBeUndefined();
        else {
          expect(Number(metricsPort)).toBeGreaterThan(0);
          const scrape = await fetch("http://127.0.0.1:" + String(metricsPort) + "/metrics");
          expect(await scrape.text()).toContain("quasit_active_sessions 0\n");
        }
        await expect(connect({ port, token, tls: { ca, servername: "wrong.test" } })).rejects.toMatchObject({
          code: "ERR_TLS_CERT_ALTNAME_INVALID",
        });
        await expect(connect({ port, token: "wrong", tls: { ca, servername: "worker.test" } })).rejects.toMatchObject({
          code: codes.unauthorized,
        });
        const client = await connect({ port, token, tls: { ca, servername: "worker.test" } });
        expect(await client.listModels("general")).toEqual([{ id: model, reasoningEfforts: ["off"] }]);
        const session = await client.createSession({ model, worker: "general" });
        await session.close();
        client.close();
      } finally {
        child.kill("SIGTERM");
        expect(await stopped).toEqual([0, null]);
      }
      expect(readFileSync(auth, "utf8")).toBe(fixture);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

test("plaintext is rejected before dialing a non-loopback endpoint", async () => {
  await expect(connect({ host: "worker.test", port: 7421, token: "test" })).rejects.toThrow("TLS");
});
