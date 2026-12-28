import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { onTestFinished } from "vitest";

/** A private copy allows edits between invocations and leaves the example clean. */
export async function ticketWorkspace() {
  const workspace = await mkdtemp(join(tmpdir(), "quasit-tickets-"));
  onTestFinished(() => rm(workspace, { recursive: true, force: true }));
  await cp(new URL("../../../../examples/tickets/tasks", import.meta.url), join(workspace, "tasks"), {
    recursive: true,
  });
  return workspace;
}
