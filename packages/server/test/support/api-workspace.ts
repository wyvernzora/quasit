import { request } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { onTestFinished } from "vitest";

import type { RunSummary } from "@quasit/core";
import { type LogEntry, openServer, type Server, type ServerHost } from "@quasit/server";

import { answerFault } from "./api-document.js";
import { echo, fakeInference, serverWorkspace, settingsOption } from "./server-workspace.js";

/**
 * Open a server with the API on a free port and the fake inference driver, or the driver given, with the other host
 * settings given, and set each of `secrets` through `PUT /secrets`. It is closed when the test finishes.
 */
export async function apiServer(
  files: Record<string, string> = echo,
  driver?: Awaited<ReturnType<ServerHost["inference"]>>,
  secrets: Record<string, string> = {},
  settings: Partial<Pick<ServerHost, "overlays" | "checkLimits" | "healthPort">> = {},
) {
  const workspace = await serverWorkspace(files);
  const fake = fakeInference();
  const entries: LogEntry[] = [];
  const server = await openServer({
    workspace,
    memory: true,
    ...(await settingsOption(workspace)),
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(driver ?? fake.driver),
    log: entry => entries.push(entry),
    ...settings,
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  if (server.apiPort === undefined) {
    throw new Error("No API port");
  }
  await putSecrets(server.apiPort, secrets);
  return { server, fake, entries, workspace, port: server.apiPort };
}

/** Set each of `secrets` through `PUT /secrets`, which answers once the connections that name it are built again. */
export async function putSecrets(port: number, secrets: Record<string, string>) {
  for (const [name, value] of Object.entries(secrets)) {
    const answer = await call(port, "PUT", "/secrets/" + name, JSON.stringify({ value }));
    if (answer.status !== 204) {
      throw new Error(`PUT /secrets/${name} answered ${String(answer.status)}`);
    }
  }
}

/** The body as JSON, or as the text itself when it is not JSON, so that an assertion shows what came back. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export interface Answer {
  status: number | undefined;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  json: unknown;
}

/**
 * One request over loopback, read to the end. A body is sent as `application/json` unless headers say not, and with a
 * `Content-Length` unless they ask for `Transfer-Encoding: chunked`.
 */
export function call(
  port: number,
  method: string,
  path: string,
  body?: string | Uint8Array,
  headers: Record<string, string | string[]> = {},
) {
  return new Promise<Answer>((resolve, reject) => {
    const type = body === undefined ? {} : { "content-type": "application/json" };
    const sent = request({ host: "127.0.0.1", port, method, path, headers: { ...type, ...headers } }, response => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (text += chunk));
      response.on("end", () => {
        // An answer of a documented operation must be the one the API document describes.
        const fault = answerFault(method, path, response.statusCode, text);
        if (fault !== undefined) {
          reject(new Error(fault));
          return;
        }
        const json = parsed(text);
        resolve({ status: response.statusCode, headers: response.headers, text, json });
      });
    });
    sent.on("error", reject);
    sent.end(body);
  });
}

/** Every run in the server's history. */
export async function runs(server: Server) {
  const all: RunSummary[] = [];
  for await (const summary of server.engine.runs.list()) {
    all.push(summary);
  }
  return all;
}

/** Read the run through the API until it is no longer running. With `appearing`, a run not yet in history is waited for. */
export async function settledRun(port: number, runId: string, appearing = false) {
  for (const deadline = Date.now() + 20_000; Date.now() < deadline;) {
    const got = await call(port, "GET", "/runs/" + runId);
    const { run } = got.json as { run?: { status: string } };
    if (!run && !appearing) {
      throw new Error(`The run is not in history: ${got.text}`);
    }
    if (run && run.status !== "running") {
      return got;
    }
    await sleep(20);
  }
  throw new Error("The run was still running after 20 seconds");
}
