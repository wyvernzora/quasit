import type { createInferenceDriver } from "../src/index.js";
import type { createScriptedDriver } from "../src/scripted.js";

type Driver = Awaited<ReturnType<typeof createInferenceDriver>>;
type ScriptedDriver = Awaited<ReturnType<typeof createScriptedDriver>>;

// @ts-expect-error A host registers the driver with the engine and never runs a job directly.
export type DirectRun = Driver["run"];
// @ts-expect-error A host registers the driver with the engine and never opens a session directly.
export type DirectSession = Driver["createSession"];
// @ts-expect-error A host registers the scripted driver with the engine and never runs a job directly.
export type ScriptedRun = ScriptedDriver["run"];
// @ts-expect-error A host registers the scripted driver with the engine and never opens a session directly.
export type ScriptedSession = ScriptedDriver["createSession"];
