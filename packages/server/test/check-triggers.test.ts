import { expect, onTestFinished, test, vi } from "vitest";

import { openServer } from "@quasit/server";

import { apiServer } from "./api-workspace.js";
import { at, checked } from "./check-workspace.js";
import { repository } from "./ref-workspace.js";
import { fakeInference, put } from "./server-workspace.js";
import { fakeTask, triggerFiles } from "./trigger-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

const items = "{ type: object, properties: { items: { type: array } }, required: [items] }";
/** The manifest of a workflow `name` whose input declares `items` unless `input` says otherwise. */
const workflow = (name: string, triggers: string, input = items) =>
  fakeTask(name, { input, extra: "triggers: " + triggers + "\n" });
const flow = (triggers: string, input?: string) => ({ "workflows/flow/task.yaml": workflow("flow", triggers, input) });

/** A diagnostic in a workflow's `task.yaml`, at the trigger entry that starts with `token`. */
const problem = (text: string, token: string, message: string, file = "workflows/flow/task.yaml", after = "") => ({
  file,
  ...at(text, token, after),
  code: "invalid",
  message,
});

interface Case {
  readonly files: Record<string, string>;
  readonly diagnostics: readonly ReturnType<typeof problem>[];
}

const cases: Record<string, () => Case> = {
  "an unknown source": () => {
    const files = flow("[{ source: claim, every: 60 }, { source: support/missing, every: 60 }]");
    const text = files["workflows/flow/task.yaml"];
    const message = "Trigger 1 of flow: Unknown source task support/missing";
    return { files, diagnostics: [problem(text, "{ source: support/missing", message)] };
  },
  "a source whose output declares no items array": () => {
    const files = { ...flow("[{ source: claim, every: 60 }]"), "tasks/claim/task.yaml": fakeTask("claim") };
    const text = files["workflows/flow/task.yaml"];
    const message = "Trigger 0 of flow: The output schema of claim declares no items array";
    return { files, diagnostics: [problem(text, "{ source: claim", message)] };
  },
  "a task source without every": () => {
    const files = flow("[{ source: claim }]");
    const text = files["workflows/flow/task.yaml"];
    return {
      files,
      diagnostics: [problem(text, "{ source: claim", "Trigger 0 of flow: The source task claim needs every")],
    };
  },
  "a workflow input without items": () => {
    const files = flow("[{ source: claim, every: 60 }]", "{ type: object, properties: { item: {} } }");
    const text = files["workflows/flow/task.yaml"];
    const message = "Trigger 0 of flow: The input schema declares no items property";
    return { files, diagnostics: [problem(text, "{ source: claim", message)] };
  },
  "invalid schedule settings": () => {
    const files = flow(
      '[{ source: schedule, with: { cron: "* * *" } }, { id: b, source: schedule, with: { zone: x } }]',
    );
    const text = files["workflows/flow/task.yaml"];
    return {
      files,
      diagnostics: [
        problem(text, "{ source: schedule", "Trigger 0 of flow: Expected five cron fields or a nickname"),
        problem(text, "{ id: b", "Trigger 1 of flow: Unknown schedule setting zone"),
      ],
    };
  },
  "two triggers with one ID": () => {
    const files = flow("[{ source: claim, every: 60 }, { source: claim, every: 5 }]");
    const text = files["workflows/flow/task.yaml"];
    const message = "Triggers 0 and 1 of flow: Both have the ID flow#claim; give one of them an id";
    return { files, diagnostics: [problem(text, "{ source: claim, every: 5", message)] };
  },
  "two broken workflows": () => {
    const first = workflow("first", "[{ source: support/missing, every: 60 }]");
    const second = workflow("second", "[{ source: claim }]");
    const files = { "workflows/first/task.yaml": first, "workflows/second/task.yaml": second };
    return {
      files,
      diagnostics: [
        problem(
          first,
          "{ source",
          "Trigger 0 of first: Unknown source task support/missing",
          "workflows/first/task.yaml",
        ),
        problem(
          second,
          "{ source",
          "Trigger 0 of second: The source task claim needs every",
          "workflows/second/task.yaml",
        ),
      ],
    };
  },
  "good triggers": () => ({
    files: flow('[{ source: claim, every: 60 }, { source: schedule, with: { cron: "@yearly" } }]'),
    diagnostics: [],
  }),
};

/** A workspace that loads and declares no trigger, so that the server starts and polls nothing. */
const base = {
  ...triggerFiles({}),
  "workflows/flow/task.yaml": fakeTask("flow", { input: items }),
  "workflows/flow/task.md": "Handle.\n",
  "workflows/first/task.yaml": fakeTask("first", { input: items }),
  "workflows/first/task.md": "Handle.\n",
  "workflows/second/task.yaml": fakeTask("second", { input: items }),
  "workflows/second/task.md": "Handle.\n",
};

test.each(Object.entries(cases))("a check reports %s in the working tree", async (_, make) => {
  const { files, diagnostics } = make();
  const { port, workspace } = await apiServer(base);
  expect(await checked(port)).toMatchObject({ ok: true, diagnostics: [] });
  await put(workspace, files);
  const answer = await checked(port);
  expect({ ok: answer.ok, diagnostics: answer.diagnostics }).toEqual({ ok: !diagnostics.length, diagnostics });
});

test.each(Object.entries(cases))("a check reports %s under an overlay", async (_, make) => {
  const { files, diagnostics } = make();
  const { port } = await apiServer(base, undefined, {}, { overlays: true });
  const answer = await checked(port, { overlay: files });
  expect({ ok: answer.ok, diagnostics: answer.diagnostics }).toEqual({ ok: !diagnostics.length, diagnostics });
  expect(await checked(port)).toMatchObject({ ok: true, diagnostics: [] });
});

test("with --ref an overlaid trigger on a missing source is reported, and the good file is not", async () => {
  const good = workflow("flow", "[{ source: claim, every: 60 }]");
  const { root } = await repository({ ...base, "workflows/flow/task.yaml": good });
  const server = await openServer({
    workspace: root,
    ref: "main",
    memory: true,
    env: {},
    apiPort: 0,
    overlays: true,
    inference: () => Promise.resolve(fakeInference().driver),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const port = server.apiPort ?? 0;
  expect(await checked(port, { overlay: { "workflows/flow/task.yaml": good } })).toMatchObject({ ok: true });
  const missing = good.replace("source: claim", "source: support/missing");
  const answer = await checked(port, { overlay: { "workflows/flow/task.yaml": missing } });
  expect(answer).toMatchObject({
    ok: false,
    diagnostics: [problem(missing, "{ source", "Trigger 0 of flow: Unknown source task support/missing")],
  });
});
