import { readFileSync, readdirSync } from "node:fs";

import { expect, test } from "vitest";

import { codes } from "@quasit/client";

import { createRuntime } from "../src/create-runtime.js";

import { access, config, credentials, withWorker } from "./codex-worker.js";

const ok = { type: "text", text: "ok" };

function inference(version: string, prompt: string) {
  return {
    authorization: "Bearer " + access(version),
    account: "private-account",
    model: "gpt-6-astra",
    effort: "low",
    input: [
      { role: "developer", content: "Complete the requested task." },
      expect.objectContaining({ role: "user", content: [{ type: "input_text", text: prompt }] }),
    ],
  };
}

test("concurrent Codex jobs share one refresh and a restarted CLI reuses only the rotated credentials", async () => {
  const store = credentials();
  store.save("initial");
  const requests = await withWorker(store, async (client, refresh) => {
    await expect(client.run({ ...config, prompt: "private-first" })).resolves.toMatchObject(ok);
    const first = await client.createSession(config);
    const second = await client.createSession(config);
    store.save("initial", 0);
    const a = first.prompt({ prompt: "private-second" });
    await Promise.race([
      refresh.started,
      a.then(() => {
        throw new Error("First prompt completed without waiting for refresh");
      }),
    ]);
    const b = second.prompt({ prompt: "private-third" });
    // RPCs on this socket are dispatched in order. The worker has started both
    // prompts by the time it replies to this subsequent discovery request.
    await client.listWorkers();
    refresh.release();
    await expect(Promise.all([a, b])).resolves.toMatchObject([ok, ok]);
    await Promise.all([first.close(), second.close()]);
  });
  expect(requests.slice(0, 2)).toEqual([
    inference("initial", "private-first"),
    { grant: "refresh_token", refresh: "private-refresh" },
  ]);
  expect(requests.slice(2)).toHaveLength(2);
  expect(requests.slice(2)).toEqual(
    expect.arrayContaining([inference("rotated", "private-second"), inference("rotated", "private-third")]),
  );
  const saved: unknown = JSON.parse(readFileSync(store.authPath, "utf8"));
  expect(saved).toEqual({
    "openai-codex": {
      type: "oauth",
      accountId: "private-account",
      access: access("rotated"),
      refresh: "private-rotated",
      expires: expect.any(Number) as unknown,
    },
  });
  const restarted = await withWorker(store, async client => {
    await expect(client.run({ ...config, prompt: "private-fresh" })).resolves.toMatchObject(ok);
  });
  expect(restarted).toEqual([inference("rotated", "private-fresh")]);
  expect(readdirSync(store.root)).toEqual(["auth.json"]);
}, 20000);

test("startup distinguishes missing provider credentials from unknown models", async () => {
  const { authPath } = credentials();
  await expect(createRuntime({ models: [config.model], authPath })).rejects.toMatchObject({
    code: codes.unavailable,
    message: `Model ${config.model} is unavailable. Check the worker's provider credentials.`,
  });
  await expect(createRuntime({ models: ["openai-codex/missing"], authPath })).rejects.toMatchObject({
    code: codes.unavailable,
    message: "Unknown configured model: openai-codex/missing",
  });
});

test("Codex rejects invalid session choices before inference and recovers after sign-in", async () => {
  const store = credentials();
  store.save("expired", 0, "private-revoked");
  const requests = await withWorker(store, async client => {
    await expect(client.createSession({ ...config, model: "openai-codex/unlisted" })).rejects.toMatchObject({
      code: codes.unavailable,
      message: "Model unavailable. Choose a model from models/list for this worker.",
    });
    const levels = (await client.listModels(config.worker))[0]?.reasoningEfforts ?? [];
    expect(levels).toContain("low");
    await expect(client.createSession({ ...config, reasoningEffort: "off" })).rejects.toMatchObject({
      code: codes.unavailable,
      message: "Unsupported reasoning level. Choose from " + levels.join(", "),
    });
    const failed = () =>
      expect(client.run({ ...config, prompt: "private-task" })).rejects.toMatchObject({
        code: codes.provider,
        message: "Provider authentication failed. Check the worker's provider credentials.",
      });
    await failed();
    expect(readFileSync(store.authPath, "utf8")).toContain("private-revoked");
    store.save("rejected");
    await failed();
  });
  expect(requests[0]).toEqual({ grant: "refresh_token", refresh: "private-revoked" });
  expect(requests.length).toBeGreaterThanOrEqual(2);
  for (const request of requests.slice(1)) expect(request).toEqual(inference("rejected", "private-task"));
  store.save("replacement");
  const recovered = await withWorker(store, async client => {
    await expect(client.run({ ...config, prompt: "private-recovery" })).resolves.toMatchObject(ok);
  });
  expect(recovered).toEqual([inference("replacement", "private-recovery")]);
}, 20000);
