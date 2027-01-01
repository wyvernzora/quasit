import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { fauxProvider, InMemoryCredentialStore } from "@earendil-works/pi-ai";

import { codes } from "@quasit/core";

import { openInferenceDriver } from "../../src/driver/create.js";
import { runtimeFor } from "../../src/pi/backend.js";
import { answer, classifier, query, submit } from "../support/classifier.js";
import { evaluatorFor } from "../support/evaluation.js";

test("without models the driver opens with no credentials and offers Pi's whole catalog", async () => {
  const runtime = await openInferenceDriver({});
  onTestFinished(() => runtime.close());
  expect(runtime.models.length).toBeGreaterThan(1);
  expect(runtime.models.map(model => model.id)).toContain("openai/gpt-4.1");
});

test("without models an unknown model fails only its own run", async () => {
  const pi = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const provider = fauxProvider({ models: [{ id: "faux-1" }] });
  pi.registerNativeProvider(provider.provider);
  const runtime = runtimeFor(pi, undefined);
  const unknown = {
    revision: "v1",
    artifact: { version: 1, payload: { model: "missing/model", instructions: "Classify the ticket topic." } },
    manifest: { ...classifier.manifest, name: "unknown" },
  };
  const { evaluate } = evaluatorFor(runtime, [unknown, classifier]);
  provider.setResponses([submit()]);
  await expect(evaluate("unknown", query)).rejects.toMatchObject({ code: codes.unavailable });
  await expect(evaluate("classify", query)).resolves.toEqual(answer);
  expect(provider.state.callCount).toBe(1);
});

test("without models an unknown model is named as unknown, not as unconfigured", async () => {
  const pi = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const runtime = runtimeFor(pi, undefined);
  onTestFinished(() => runtime.close());
  await expect(runtime.createSession({ model: "missing/model" })).rejects.toMatchObject({
    code: codes.unavailable,
    message: "Unknown model. Choose a provider/model Pi knows.",
  });
});

test("an explicitly empty allowlist is rejected", async () => {
  await expect(openInferenceDriver({ models: [] })).rejects.toMatchObject({ code: codes.invalid });
});

test("without models a credentials path opens the driver and nothing is written outside its directory", async () => {
  const root = mkdtempSync(join(tmpdir(), "quasit-any-model-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const home = join(root, "home");
  const auth = join(root, "auth");
  mkdirSync(home);
  mkdirSync(auth);
  vi.stubEnv("HOME", home);
  vi.stubGlobal("fetch", () => Promise.reject(new Error("No network in tests")));
  onTestFinished(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const runtime = await openInferenceDriver({ authPath: join(auth, "auth.json") });
  expect(runtime.models.length).toBeGreaterThan(1);
  await runtime.close();
  expect(readdirSync(root).sort()).toEqual(["auth", "home"]);
  expect(readdirSync(home)).toEqual([]);
});
