import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { onTestFinished } from "vitest";

import { codes, type Execution, type JsonObject, QuasitError, type TaskDriver } from "@quasit/core";
import { openServer, type Server } from "@quasit/server";

import { parseYaml } from "../../src/settings/parse-yaml.js";

/** Where a workspace of these fixtures keeps the settings document its server starts with. */
export const settingsFile = "settings.json";

/**
 * The text of a `settingsFile` that holds the connections given as YAML, as an operator would write them, and the
 * workflows given.
 */
export const connectionSettings = (connections: string, workflows: JsonObject[] = []) =>
  JSON.stringify({ workflows, connections: parseYaml(connections) ?? {} });

/** The text of the `settingsFile` among `files`, or of an empty document, with `server` merged into its own. */
export function serverSettings(files: Record<string, string>, server: JsonObject) {
  const document = JSON.parse(files[settingsFile] ?? "{}") as { server?: JsonObject };
  return JSON.stringify({ ...document, server: { ...document.server, ...server } });
}

/** `files` with `server` merged into the server settings of their `settingsFile`. */
export const withServer = (files: Record<string, string>, server: JsonObject) => ({
  ...files,
  [settingsFile]: serverSettings(files, server),
});

/** The host's `settings` for the `settingsFile` of the workspace, if it has one. */
export const settingsOption = (workspace: string) =>
  access(join(workspace, settingsFile)).then(
    () => ({ settings: join(workspace, settingsFile) }),
    () => ({}),
  );

export const echo = {
  "tasks/echo/task.yaml":
    "description: Return the input\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n",
  "tasks/echo/task.ts": "export default (input: object) => ({ ...input });\n",
};

/** An inference task whose `model` selects what the fake driver does. */
export function inference(model: string, extra = "") {
  return `description: Fake inference\ndriver: inference\nmodel: ${model}\ninput: { type: object }\noutput: { type: object }\n${extra}`;
}

/** A temporary workspace holding the given files. It is removed when the test finishes. */
export async function serverWorkspace(files: Record<string, string>) {
  const workspace = await mkdtemp(join(tmpdir(), "quasit-server-"));
  onTestFinished(() => rm(workspace, { recursive: true, force: true }));
  await put(workspace, files);
  return workspace;
}

export async function put(workspace: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(workspace, path)), { recursive: true });
    await writeFile(join(workspace, path), content);
  }
}

/**
 * Stands in for the inference driver. `fake/hold` waits for `release()` or cancellation, `refused/model` fails
 * to open, and any other model returns `{}` at once. Every run records one user message when capture is on.
 */
export function fakeInference() {
  const held: PromiseWithResolvers<undefined>[] = [];
  let entered = Promise.withResolvers<undefined>();
  const fake = {
    closed: 0,
    captured: [] as boolean[],
    /** Resolves once `count` runs are holding. */
    async holding(count: number) {
      while (held.length < count) {
        await entered.promise;
      }
    },
    release() {
      for (const gate of held.splice(0)) {
        gate.resolve(undefined);
      }
    },
    driver: {
      versions: [1],
      close() {
        fake.closed++;
        return Promise.resolve();
      },
      open({ payload }, _contract, invocation): Promise<Execution> {
        if (payload.model === "refused/model") {
          return Promise.reject(new QuasitError(codes.unavailable, "Refused"));
        }
        return Promise.resolve({
          async run() {
            fake.captured.push(invocation.recordMessage !== undefined);
            invocation.recordMessage?.({ role: "user", text: "hello" });
            if (payload.model !== "fake/hold") {
              return {};
            }
            const gate = Promise.withResolvers<undefined>();
            held.push(gate);
            entered.resolve(undefined);
            entered = Promise.withResolvers<undefined>();
            const abort = () => {
              gate.reject(invocation.signal.reason);
            };
            invocation.signal.addEventListener("abort", abort, { once: true });
            await gate.promise;
            return {};
          },
          dispose: () => Promise.resolve(),
        });
      },
    } satisfies TaskDriver,
  };
  return fake;
}

/** Open a server over the workspace with the fake inference driver. It is closed when the test finishes. */
export async function serve(workspace: string, fake = fakeInference(), env: Record<string, string> = {}) {
  const server: Server = await openServer({
    workspace,
    memory: true,
    ...(await settingsOption(workspace)),
    env,
    inference: () => Promise.resolve(fake.driver),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  return { server, fake };
}
