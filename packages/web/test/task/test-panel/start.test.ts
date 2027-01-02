import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { NamedTask } from "../../../src/saved/members.js";
import type { Asked } from "../../../src/task/test-panel/call-paths.js";
import type { Typed } from "../../../src/task/test-panel/run.js";
import { refusal } from "../../support/saved-api.js";
import { draftServer } from "../../support/saved-draft.js";
import { connectionOf, settingsOf } from "../../support/settings-api.js";
import { byTarget, entry, idOf, tools } from "../../support/task-code.js";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { visibilityState: "visible" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

interface Checked extends Asked {
  readonly snapshotId: string;
}
interface Started {
  readonly requestId: string;
  readonly start: Checked & { readonly validationId: string };
}

/** What the server does before it answers the next request, or answers in its place. */
interface Next {
  /** Before the next check has ended, and after it, when the answer is on its way. */
  onCheck?: (() => unknown) | undefined;
  onAnswer?: (() => unknown) | undefined;
  /** While the workspace is read. */
  onWorkspace?: (() => unknown) | undefined;
  readonly starts: (() => Response)[];
  tools: typeof tools;
  isWorkspaceDown?: boolean;
  isDraftSlow?: boolean;
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** What the server tells of tests, each of which it lets start. */
function testServer(server: ReturnType<typeof draftServer>) {
  const checks: Checked[] = [];
  const starts: Started[] = [];
  const next: Next = { starts: [], tools };
  const completed = ({ requestId }: Pick<Started, "requestId">) =>
    Response.json({ state: "completed", requestId, result: { runId: "r1" }, heads: server.heads });
  const answers: Record<string, (body: string) => Response | Promise<Response>> = {
    "/v2/settings": () =>
      Response.json(
        settingsOf({
          ...{ heads: server.heads, builtins: [{ id: "own kv/get", name: "kv/get" }] },
          connections: [connectionOf({ connectionId: "crm-id", name: "crm" })],
        }),
      ),
    "/v2/tools": () => Response.json(next.tools),
    "/v2/checks/test": async body => {
      checks.push(JSON.parse(body) as Checked);
      const validation = { validationId: "check" + String(checks.length), expiresAt: 1 };
      const { onCheck, onAnswer } = next;
      next.onCheck = undefined;
      next.onAnswer = undefined;
      await onCheck?.();
      const { heads } = server;
      await onAnswer?.();
      return Response.json({ state: "checked", heads, report: { tasks: [] }, validation });
    },
    "/v2/runs": body => {
      const started = JSON.parse(body) as Started;
      starts.push(started);
      return next.starts.shift()?.() ?? completed(started);
    },
    "/v2/receipts/lookup": body => {
      const sent = starts.find(({ requestId }) => requestId === (JSON.parse(body) as Started).requestId);
      return sent ? completed(sent) : refusal(404);
    },
  };
  return { checks, starts, next, completed, answers };
}

/** The panel of the first of these tasks of a draft, with what the server is asked of its tests. */
async function openedPanel(task: NamedTask, ...others: NamedTask[]) {
  const server = draftServer(task, ...others);
  const { answers, next, ...told } = testServer(server);
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", async (path: string, init: { readonly body?: string }) => {
    if (path === "/v2/workspace" && next.isWorkspaceDown) {
      return refusal(503);
    }
    if (path === "/v2/workspace") {
      const { onWorkspace } = next;
      next.onWorkspace = undefined;
      onWorkspace?.();
    }
    if (path === "/v2/workspace/read" && next.isDraftSlow) {
      await pause(5_000);
    }
    return answers[path] ? answers[path](init.body ?? "") : fetch(path, init);
  });
  const { draft } = await import("../../../src/saved/members.js");
  const { sessionOf } = await import("../../../src/draft/session.js");
  const { startTest } = await import("../../../src/task/test-panel/start.js");
  const { leavePanel, testsOf } = await import("../../../src/task/test-panel/store.js");
  const { standingFaults } = await import("../../../src/task/test-panel/refused.js");
  const { openFrom } = await import("../../../src/task/test-panel/source.js");
  const { readTools } = await import("../../../src/task/grant-tool/tools.js");
  const { settings } = await import("../../../src/saved/settings.js");
  draft.subscribe(() => undefined);
  settings.subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(100);
  const { taskId } = task;
  const typed: { now: Typed } = {
    now: { input: "{}", modes: new Map(), mocks: new Map(), allowances: new Map(), source: undefined },
  };
  const press = async (writes: readonly string[] = []) => {
    void startTest({ taskId, typed: () => typed.now, writes: new Set(writes) });
    await vi.advanceTimersByTimeAsync(20_000);
    return testsOf(taskId);
  };
  const leave = () => {
    leavePanel(taskId);
  };
  const refill = () => {
    openFrom(taskId, { name: "run a", input: {}, recorded: [] });
  };
  const faults = () => standingFaults(testsOf(taskId).refused, typed.now);
  return {
    ...{ ...told, server, next, typed, press, leave, refill, readTools, faults },
    ...{ session: sessionOf(task), sessionOf },
  };
}

const reader = entry("reader", "typescript", ["kv/get", "crm/update_contact"]);

test("what was typed is saved, and the test is of that snapshot and no older one", async () => {
  const { server, session, checks, starts, press } = await openedPanel(reader);
  session.edit({ source: "B" });
  const { tests } = await press();
  expect(server.saves).toHaveLength(1);
  expect(server.heads.draftId).not.toBe("d1");
  expect(checks.map(({ snapshotId }) => snapshotId)).toEqual([server.heads.draftId]);
  expect(starts.map(({ start }) => [start.snapshotId, start.validationId])).toEqual([[server.heads.draftId, "check1"]]);
  expect(tests).toEqual([{ n: 1, runId: "r1", versionId: server.tasks.get(reader.taskId)?.versionId }]);
});

test("a tool that is not chosen may not be called, and a mode that changes after a check is checked anew", async () => {
  const { checks, starts, next, typed, press } = await openedPanel(reader);
  next.onCheck = () => {
    typed.now = { ...typed.now, modes: byTarget({ "kv/get": "live" as const }) };
  };
  await press();
  const live = { kind: "builtin", id: "own kv/get" };
  expect(checks.map(({ may }) => may.live)).toEqual([[], [live]]);
  expect(starts.map(({ start }) => [start.validationId, start.may.live])).toEqual([["check2", [live]]]);
});

test("an input that loses only the sign of its zero during a check is checked anew", async () => {
  const { starts, next, typed, press } = await openedPanel(reader);
  typed.now = { ...typed.now, input: '{"n":-0}' };
  next.onCheck = () => {
    typed.now = { ...typed.now, input: '{"n":0}' };
  };
  await press();
  expect(starts.map(({ start }) => [start.validationId, start.given])).toEqual([
    ["check2", { input: { n: 0 }, answers: [] }],
  ]);
});

test("a write that became live after the press starts nothing until the button that says so is pressed", async () => {
  const { starts, next, typed, press } = await openedPanel(reader);
  next.onCheck = () => {
    typed.now = { ...typed.now, modes: byTarget({ "crm/update_contact": "live" as const }) };
  };
  expect((await press()).refusal).toContain("crm/update_contact would write for real by now");
  expect(starts).toEqual([]);
  await press([idOf("crm/update_contact")]);
  expect(starts).toHaveLength(1);
});

test("a prompt task starts only with a model allowed for its version, and an edit asks again", async () => {
  const { server, session, checks, starts, typed, press } = await openedPanel(entry("prompt", "inference", []));
  const allow = (versionId: string) => {
    const allowance = { allowedVersion: versionId, maxRequests: "5", maxTokens: "60" };
    typed.now = { ...typed.now, allowances: new Map([["id of prompt", allowance]]) };
  };
  await press();
  allow("id of prompt-1");
  session.edit({ source: "B" });
  expect((await press()).refusal).toContain("allow the model for prompt");
  expect([checks, starts]).toEqual([[], []]);
  const version = server.tasks.get("id of prompt")?.versionId ?? "";
  allow(version);
  await press();
  const grant = { taskId: "id of prompt", version, provider: "lab", model: "small", maxRequests: 5, maxTokens: 60 };
  expect(starts.map(({ start }) => start.may.modelGrants)).toEqual([[grant]]);
});

test("a start whose answer is lost is found again as the one run that it is", async () => {
  const { starts, next, press } = await openedPanel(reader);
  next.starts.push(() => {
    throw new TypeError("Failed to fetch");
  });
  expect(await press()).toMatchObject({ tests: [{ n: 1, runId: "r1" }], refusal: undefined });
  expect(starts).toHaveLength(1);
});

test("a check that is refused says why, and one that does not hold any more is made again without a word", async () => {
  const { checks, next, press } = await openedPanel(reader);
  const refusing = (code: string, kind: string) => () =>
    Response.json({ code: "rejected", refusals: [{ code, kind, id: reader.taskId }] }, { status: 422 });
  next.starts.push(refusing("outdated_check", "check"), refusing("input_refused", "task"));
  expect(await press()).toMatchObject({
    tests: [],
    refusal: "Nothing was started: the task does not take this input (reader).",
  });
  expect(checks).toHaveLength(2);
  next.starts.push(() => refusal(400, "inexact_number"));
  expect((await press()).refusal).toMatch(/whole number further from 0 than 9007199254740991 .* Write it as text/);
});

test("what the server has against a value is told where it was typed until that is another one", async () => {
  const { next, typed, press, faults } = await openedPanel(reader);
  const update = idOf("crm/update_contact");
  const get = idOf("kv/get");
  const modes = new Map([update, get].map(id => [id, "mocked" as const]));
  typed.now = { ...typed.now, modes, mocks: new Map([[update, "{}"]]) };
  const misfit = { code: "schema_mismatch", message: "is missing" };
  const refusals = [
    { code: "input_refused", kind: "task", id: reader.taskId, pointer: "/a~1b/0/n", message: "must be integer" },
    { ...misfit, kind: "connection", id: "crm-id", tool: "update_contact", pointer: "/output/ok" },
    { ...misfit, kind: "builtin", id: "own kv/get", pointer: "/input/key" },
    { code: "unknown_task", kind: "task", id: "gone" },
  ];
  next.starts.push(() => Response.json({ code: "rejected", refusals }, { status: 422 }));
  expect((await press()).refusal).toBe(
    "Nothing was started: some of what was typed does not fit, as is said above; there is no such task.",
  );
  const ofGet = [
    get,
    "This is not an answer that it gives: key is missing, in the input it was recorded for.",
  ] as const;
  expect(faults()).toEqual({
    input: "The task does not take this: a/b.0.n must be integer.",
    answers: new Map([[update, "This is not an answer that it gives: ok is missing."], ofGet]),
  });
  typed.now = { ...typed.now, input: '{"n":1}', mocks: new Map([[update, '{"ok":1}']]) };
  expect(faults()).toEqual({ input: undefined, answers: new Map([ofGet]) });
  typed.now = { ...typed.now, modes: new Map() };
  expect(faults().answers).toEqual(new Map());
  typed.now = { ...typed.now, input: "{}" };
  await press();
  expect(faults().input).toBeUndefined();
});

type Opened = Awaited<ReturnType<typeof openedPanel>>;

test.each<[string, (opened: Opened) => void]>([
  [
    "typed here and not saved yet",
    ({ next, session }) => {
      next.onAnswer = () => {
        session.edit({ source: "C" });
      };
    },
  ],
  [
    "typed here and saved by then",
    ({ next, session }) => {
      next.onAnswer = () => {
        session.edit({ source: "C" });
        return pause(3_000);
      };
    },
  ],
  [
    "typed here and saved by then, but not read again",
    ({ next, session }) => {
      next.onAnswer = () => {
        session.edit({ source: "C" });
        next.isDraftSlow = true;
        return pause(3_000);
      };
    },
  ],
  [
    "saved in another window",
    ({ next, server }) => {
      next.onCheck = () => {
        server.put({ ...reader, source: "C", versionId: "C" });
      };
    },
  ],
])("what is %s while the test is checked is checked and started too", async (_how, change) => {
  const opened = await openedPanel(reader);
  change(opened);
  const { server, starts, press } = opened;
  await press();
  expect(server.tasks.get(reader.taskId)?.source).toBe("C");
  expect(starts.map(({ start }) => [start.validationId, start.snapshotId])).toEqual([["check2", server.heads.draftId]]);
});

test("nothing starts once the draft cannot be read after a save that came during the check", async () => {
  const { next, session, starts, press } = await openedPanel(reader);
  next.onAnswer = () => {
    session.edit({ source: "B" });
    next.isWorkspaceDown = true;
    return pause(3_000);
  };
  expect((await press()).refusal).toBe("Nothing was started, since the draft could not be read.");
  expect(starts).toEqual([]);
});

test("nothing starts once the draft cannot be read after the save", async () => {
  const { next, server, session, checks, press } = await openedPanel(reader);
  session.edit({ source: "B" });
  server.answers.push(request => {
    next.isWorkspaceDown = true;
    return server.save(request);
  });
  expect(await press()).toMatchObject({
    tests: [],
    refusal: "Nothing was started, since the draft could not be read.",
  });
  expect(checks).toEqual([]);
});

test("a tool that only read when the button was pressed starts nothing once it writes", async () => {
  const { next, readTools, starts, typed, press } = await openedPanel(reader);
  const listedAs = (readOnly: boolean) => ({
    ...tools,
    connections: tools.connections.map(each => ({ ...each, tools: each.tools.map(tool => ({ ...tool, readOnly })) })),
  });
  typed.now = { ...typed.now, modes: byTarget({ "crm/update_contact": "live" as const }) };
  next.tools = listedAs(true);
  await readTools();
  next.onCheck = () => {
    next.tools = listedAs(false);
    return readTools();
  };
  expect((await press()).refusal).toContain("crm/update_contact would write for real by now");
  expect(starts).toEqual([]);
});

test("a start that was not sent is given up once its panel is left, and one that was sent goes on", async () => {
  const { next, starts, press, leave, completed } = await openedPanel(reader);
  next.onCheck = leave;
  expect(await press()).toMatchObject({
    tests: [],
    refusal: "Nothing was started, since the panel was left or opened anew.",
  });
  expect(starts).toEqual([]);
  next.starts.push(() => {
    leave();
    return completed(starts[0] ?? expect.fail("Nothing was sent"));
  });
  expect(await press()).toMatchObject({ tests: [{ n: 1, runId: "r1" }], refusal: undefined });
});

test("a panel that is left while the workspace is read before the start sends nothing", async () => {
  const { next, checks, starts, press, leave } = await openedPanel(reader);
  next.onAnswer = () => {
    // The workspace is read before a start only once what is held of it is half an hour old.
    vi.setSystemTime(Date.now() + 31 * 60_000);
    next.onWorkspace = leave;
  };
  expect(await press()).toMatchObject({
    tests: [],
    refusal: "Nothing was started, since the panel was left or opened anew.",
  });
  expect(checks).toHaveLength(1);
  expect(starts).toEqual([]);
});

test("an input that changes while the workspace is read before the start is checked anew", async () => {
  const { next, starts, typed, press } = await openedPanel(reader);
  next.onAnswer = () => {
    vi.setSystemTime(Date.now() + 31 * 60_000);
    next.onWorkspace = () => {
      typed.now = { ...typed.now, input: '{"n":1}' };
    };
  };
  await press();
  expect(starts.map(({ start }) => [start.validationId, start.given])).toEqual([
    ["check2", { input: { n: 1 }, answers: [] }],
  ]);
});

test.each<[string, (opened: Opened) => Response]>([
  ["started", ({ completed, starts }) => completed(starts[0] ?? expect.fail("Nothing was sent"))],
  ["refused", () => refusal(400, "inexact_number")],
])(
  "a test that is %s after its panel was opened from a run says nothing there, and the next is listed",
  async (_how, answer) => {
    const opened = await openedPanel(reader);
    const { next, starts, press, refill } = opened;
    next.starts.push(() => {
      refill();
      return answer(opened);
    });
    const { tests, refusal: shown, starting } = await press();
    expect(starts).toHaveLength(1);
    expect({ tests, shown, starting }).toEqual({ tests: [], shown: undefined, starting: undefined });
    expect((await press()).tests).toMatchObject([{ n: 1, runId: "r1" }]);
  },
);

test("a task that is not saved is named, and so is one of which that is not known", async () => {
  const other = entry("other", "typescript", []);
  const { server, sessionOf, checks, press } = await openedPanel(reader, other);
  server.answers.push(() => refusal(422));
  sessionOf(other).edit({ source: "B" });
  expect((await press()).refusal).toBe("Nothing was started: other is not saved.");
  server.answers.push(
    ...Array.from({ length: 4 }, () => () => {
      throw new TypeError("Failed to fetch");
    }),
  );
  sessionOf(other).edit({ source: "C" });
  expect((await press()).refusal).toBe("Nothing was started: it is not known whether other is saved.");
  expect(checks).toEqual([]);
});
