import { expect, test, vi } from "vitest";

import type { JsonObject } from "@quasit/core";

import { git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { api, manifest, yearly } from "../support/pull-workspace.js";
import { checked, publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";
import { settingsFile, workflow, workflowId } from "../support/trigger-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const items = "{ type: object, properties: { items: { type: array }, mode: { type: string } } }";
/** A workflow that starts `fixed` with the fixed input `{ mode: "quick" }`. */
const fixed = workflow(
  "fixed",
  "fixed",
  { source: "schedule", with: { cron: "0 0 1 1 *" } },
  { input: { mode: "quick" } },
);
/** `checked` with a task `fixed`, which `fixed` starts, and a task `cased` with a saved case. */
const files = {
  ...checked,
  "tasks/fixed/task.yaml": manifest("", items),
  "tasks/fixed/task.ts": "export default () => ({});\n",
  "tasks/cased/task.yaml": manifest(),
  "tasks/cased/task.ts": "export default () => ({});\n",
  "tasks/cased/cases/one.json": "{}\n",
  [settingsFile]: JSON.stringify({ workflows: [yearly, fixed], connections: { api }, server: { onFailure: "notify" } }),
};

type Server = Awaited<ReturnType<typeof publishServer>>;
/** What a case does before the publish: the draft's overlay, and anything else it changes first. */
interface Case {
  readonly overlay: JsonObject;
  readonly before?: (p: Server) => Promise<unknown>;
  readonly version?: (stored: number) => number;
  readonly message?: string;
  /** Whether a commit was written before the refusal, which the log line then names. */
  readonly written?: boolean;
}

const second = echoing("second");
const typeError = 'export default (input: object) => { const n: number = "text"; return { ...input, n }; };\n';
const unbound = manifest("tools: [{ alias: t, target: support/nothere }]\n");
const untraced = {
  "tasks/echo/task.yaml": manifest("tools: [{ alias: t, target: notify }]\n"),
  "tasks/echo/task.ts": "export default (input: object, context: any) => ({ ...input, n: context.tools.t });\n",
};

test.each<[string, Case, number, unknown]>([
  ["a wrong version", { overlay: second, version: stored => stored + 1 }, 409, { code: "conflict" }],
  [
    "a draft made on another commit",
    {
      overlay: second,
      before: async p => {
        await p.advance(echoing("other"));
        expect((await call(p.port, "POST", "/pull", "")).status).toBe(200);
      },
    },
    409,
    { code: "stale", paths: ["tasks/echo/task.ts"] },
  ],
  [
    "a branch ahead of the deployed commit",
    { overlay: second, before: p => p.advance(echoing("other")) },
    409,
    { code: "behind" },
  ],
  [
    "an empty message",
    { overlay: second, message: "" },
    400,
    { code: "invalid", message: "Expected text at /message" },
  ],
  [
    "a message with a NUL",
    { overlay: second, message: "a\0b" },
    400,
    { code: "invalid", message: "Expected no NUL at /message" },
  ],
  ["an empty draft", { overlay: {} }, 400, { code: "invalid", message: "The draft changes nothing: it holds no file" }],
  [
    "a type error",
    { overlay: { "tasks/echo/task.ts": typeError } },
    422,
    {
      code: "rejected",
      check: {
        ok: false,
        diagnostics: [
          {
            file: "tasks/echo/task.ts",
            line: 1,
            column: 43,
            code: "TS2322",
            message: expect.stringMatching(/number/) as string,
          },
        ],
        unreachable: [],
        unusable: [],
        unverified: [],
        references: [],
        unreferenced: [],
      },
    },
  ],
  [
    "a binding to no tool",
    { overlay: { "tasks/echo/task.yaml": unbound } },
    422,
    {
      code: "rejected",
      check: {
        ok: false,
        diagnostics: [
          {
            file: "tasks/echo/task.yaml",
            line: 5,
            column: 9,
            code: "unavailable",
            message: "Missing or ambiguous tool: support/nothere",
          },
        ],
        unreachable: [],
        unusable: [],
        unverified: [],
        references: [],
        unreferenced: [{ file: "tasks/echo/task.yaml", alias: "t" }],
      },
    },
  ],
  [
    "a use of the tools that hides which tool is meant",
    { overlay: untraced },
    422,
    {
      code: "rejected",
      check: {
        ok: false,
        diagnostics: [
          {
            file: "tasks/echo/task.ts",
            line: 1,
            column: 1,
            code: "untraceable",
            message:
              "The default export's second parameter is typed `Context`, so that its `tools` are used only by naming a tool",
          },
        ],
        unreachable: [],
        unusable: [],
        unverified: [],
        references: [],
        unreferenced: [{ file: "tasks/echo/task.yaml", alias: "t" }],
      },
    },
  ],
  [
    "the deletion of the task an enabled workflow starts",
    { overlay: { "tasks/yearly/task.yaml": null, "tasks/yearly/task.ts": null }, written: true },
    422,
    { code: "rejected", message: `Workflow ${workflowId("yearly")}: Unknown task at /settings/workflows/0/task` },
  ],
  [
    "a schema the fixed input of an enabled workflow no longer fits",
    {
      overlay: {
        "tasks/fixed/task.yaml": manifest("", items.replace("mode: { type: string }", "mode: { type: number }")),
      },
      written: true,
    },
    422,
    {
      code: "rejected",
      message: `Workflow ${workflowId("fixed")}: The input schema of the task refuses the fixed input at /settings/workflows/1/input`,
    },
  ],
  [
    "the deletion of a task that leaves its saved cases in the commit",
    { overlay: { "tasks/cased/task.yaml": null, "tasks/cased/task.ts": null }, written: true },
    422,
    { code: "rejected", message: expect.stringMatching(/^[0-9a-f]{12}:tasks\/cased\//) as string },
  ],
])("a publish of %s is refused, logged, and changes nothing", async (_, given, status, json) => {
  const p = await publishServer(files);
  const stored = await p.draft(given.overlay);
  await given.before?.(p);
  const before = await p.snapshot();
  const answer = await p.publish(given.version?.(stored) ?? stored, given.message);
  expect([answer.status, answer.json]).toEqual([status, json]);
  expect(await p.snapshot()).toEqual(before);
  const code = (json as { code: string }).code;
  const [line, ...more] = p.seen("publish refused");
  expect(more).toEqual([]);
  expect(line).toEqual({
    level: "error",
    msg: "publish refused",
    code,
    from: before.commit,
    ...(given.written === true && { to: expect.stringMatching(/^[0-9a-f]{40}$/) as string }),
    reason: expect.any(String) as string,
  });
  if (given.written === true) {
    expect(git(p.root, "cat-file", "-t", String(line?.to))).toBe("commit");
  }
  expect(p.seen("published")).toEqual([]);
  expect(p.entries.filter(entry => entry.msg === "notification sent")).toEqual([]);
  // The refusal released the workspace: a write is stored, not refused as busy.
  expect(await p.draft(second)).toBeGreaterThan(stored);
});
