import * as api from "@quasit/api";

import { ClientError, serverSender } from "../server/request.js";

/** A run ID as the engine makes one, so it can be printed and put in a path as it is. */
const enginesRunId = /^[A-Za-z0-9-]{1,128}$/;

/**
 * Start a run with `POST /runs` and resolve with its ID. A run under an overlay waits as long as a check, since the
 * server loads the overlaid workspace first and may take a check's deadline doing so.
 */
export async function startRun(server: string, body: object, timeoutMs = "overlay" in body ? 120_000 : 30_000) {
  const via = serverSender(server, { timeoutMs, expected: 202 });
  // The server judges the body, so whatever object the caller gives is sent.
  const { runId } = await api.startRun(body as api.StartRunBody, { via });
  if (!enginesRunId.test(runId)) {
    throw new ClientError("The server's answer is not a started run");
  }
  return runId;
}

/** Read a run with `GET /runs/<runId>`. */
export const readRun = (server: string, id: string, timeoutMs = 30_000) =>
  api.readRun(id, { via: serverSender(server, { timeoutMs }) });

/** Consecutive failed reads that end the wait. */
const attempts = 5;

/**
 * Read the run until it is no longer `running`, with no deadline of its own, since a run may take half an hour. The
 * reads start 100 ms apart and back off to 2 s. A failed read is tried again, and only `attempts` failures in a row end
 * the wait, naming the run so it can be read later.
 */
export async function waitForRun(server: string, id: string): Promise<api.ReadRun200> {
  let failures = 0;
  for (let delay = 100; ; delay = Math.min(delay * 2, 2000)) {
    try {
      const answer = await readRun(server, id);
      failures = 0;
      if (answer.run.status !== "running") {
        return answer;
      }
    } catch (error) {
      if (!(error instanceof ClientError)) {
        throw error;
      }
      if (++failures === attempts) {
        throw new ClientError(
          `The run ${id} could not be read ${String(attempts)} times in a row, and may still be running: ` +
            error.message,
        );
      }
    }
    // The global timer, which a test's fake clock can drive.
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}
