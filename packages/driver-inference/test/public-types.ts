import type { createInferenceDriver } from "../src/index.js";

type Driver = Awaited<ReturnType<typeof createInferenceDriver>>;

// @ts-expect-error A host registers the driver with the engine and never runs a job directly.
export type DirectRun = Driver["run"];
// @ts-expect-error A host registers the driver with the engine and never opens a session directly.
export type DirectSession = Driver["createSession"];
