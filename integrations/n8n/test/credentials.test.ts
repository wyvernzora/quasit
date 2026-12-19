import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { listen, type WorkerOptions } from "@quasit/worker";

import { Quasit } from "../src/index.js";

import { credential, data, editor } from "./fixture.js";

const {
  credentialTest: { testConnection },
  loadOptions,
} = new Quasit().methods;

async function worker(tls?: WorkerOptions["tls"]) {
  const runtime = {
    models: [{ id: "example/text", reasoningEfforts: ["low" as const, "high" as const] }],
    open: vi.fn(() => Promise.reject(new Error("Unexpected session"))),
    settle: () => Promise.resolve(),
  };
  const server = await listen({ token: data.token, runtime, ...(tls && { tls }) });
  onTestFinished(async () => {
    await server.close();
    expect(runtime.open).not.toHaveBeenCalled();
    expect(server.stats().opened).toBe(0);
  });
  return { ...data, port: server.port };
}

test("authenticates and discovers a standalone worker through the SDK without opening sessions", async () => {
  const fields = await worker();
  const ctx = editor(fields, { worker: "general", model: "example/text" });
  await expect(testConnection(credential(fields))).resolves.toMatchObject({ status: "OK" });
  await expect(loadOptions.getWorkers.call(ctx)).resolves.toEqual([{ name: "general", value: "general" }]);
  await expect(loadOptions.getModels.call(ctx)).resolves.toEqual([{ name: "example/text", value: "example/text" }]);
  await expect(loadOptions.getReasoningEfforts.call(ctx)).resolves.toEqual([
    { name: "Worker Default", value: "" },
    { name: "low", value: "low" },
    { name: "high", value: "high" },
  ]);
  const stale = editor(fields, { worker: "gone", model: "example/text" });
  await expect(loadOptions.getModels.call(stale)).rejects.toThrow("Worker unavailable");
  await expect(loadOptions.getReasoningEfforts.call(stale)).rejects.toThrow("Worker unavailable");
  const bad = { ...fields, token: "private-wrong" };
  await expect(testConnection(credential(bad))).resolves.toEqual({
    status: "Error",
    message: "Quasit rejected the bearer token.",
  });
  await expect(loadOptions.getWorkers.call(editor(bad))).rejects.toThrow("rejected the bearer token");
});

test("accepts decimal ports returned as strings by credential expressions", async () => {
  const fields = await worker();
  await expect(testConnection(credential({ ...fields, port: ` ${String(fields.port)} ` }))).resolves.toMatchObject({
    status: "OK",
  });
});

test.each(["", "0", "1e3", "0x20", "1.0", "65536", "7421x"])("rejects invalid port expression %j", async port => {
  await expect(testConnection(credential({ ...data, port }))).resolves.toEqual({
    status: "Error",
    message: "Enter a port from 1 to 65535.",
  });
});

test("TLS verifies both the issuer and the requested host name", async () => {
  const root = mkdtempSync(join(tmpdir(), "quasit-n8n-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const cert = join(root, "cert.pem");
  const key = join(root, "key.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=worker.test",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  const ca = readFileSync(cert);
  const endpoint = await worker({ cert: ca, key: readFileSync(key) });
  const fields = { ...endpoint, tls: true, servername: "worker.test" };
  for (const invalid of [
    fields,
    { ...fields, ca: ca.toString(), servername: "wrong.test" },
    { ...fields, ca: ca.toString(), servername: "" },
  ]) {
    const result = await testConnection(credential(invalid));
    expect(result.status).toBe("Error");
    expect(result.message).toContain("TLS");
    expect(result.message).not.toMatch(/private-|BEGIN CERTIFICATE|worker\.test/);
  }
  await expect(testConnection(credential({ ...fields, ca: ca.toString() }))).resolves.toMatchObject({ status: "OK" });
});

test.each([
  { host: "" },
  { port: 0 },
  { port: 1.5 },
  { port: 65536 },
  { token: "" },
  { tls: "false" },
  { host: "worker.test" },
  { host: "localhost" },
])("rejects invalid or non-loopback plaintext settings %j", async invalid => {
  const result = await testConnection(credential({ ...data, ...invalid }));
  expect(result.status).toBe("Error");
  expect(result.message).not.toContain(data.token);
  if ("host" in invalid && invalid.host) expect(result.message).toContain("TLS");
});
