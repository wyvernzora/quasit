import { expect, test, vi } from "vitest";

import { serve, serverWorkspace } from "./server-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const manifest = (tools = "") =>
  `description: Test\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n${tools}`;
/** A task that calls the tool `next` and puts its own step before the steps it answers. */
const calling = (step: string) =>
  `export default async (input, { tools }) => ({ steps: [${JSON.stringify(step)}, ...(await tools.next(input)).steps] });\n`;

test("a task under tasks/ calls a workflow, which calls a task under tasks/", async () => {
  const workspace = await serverWorkspace({
    "tasks/outer/task.yaml": manifest("tools: [{ alias: next, target: triage/review }]\n"),
    "tasks/outer/task.ts": calling("outer"),
    "workflows/triage/review/task.yaml": manifest("tools: [{ alias: next, target: triage/classify }]\n"),
    "workflows/triage/review/task.ts": calling("review"),
    "tasks/triage/classify/task.yaml": manifest(),
    "tasks/triage/classify/task.ts": 'export default () => ({ steps: ["classify"] });\n',
  });
  const { server } = await serve(workspace);
  await expect(server.engine.invoke("outer", {})).resolves.toMatchObject({
    output: { steps: ["outer", "review", "classify"] },
  });
});
