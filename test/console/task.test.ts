import { expect, test, vi } from "vitest";

import { changed, published } from "../../packages/server/test/support/saved/commands.js";
import { mailServer } from "../../packages/server/test/support/saved/run-host.js";
import { markup, textOf } from "../../packages/web/test/support/markup.js";
import type { TaskView } from "../../packages/web/src/task/view.js";

import { openedConsole } from "./opened-console.js";

/** What the page of tasks goes by, over a server with the connection `mail`, with everything followed. */
async function openedTasks() {
  const { via } = await openedConsole();
  const mail = { op: "setConnection", name: "mail", driver: "mcp", address: (await mailServer()).url };
  await changed(via, [{ ...mail, auth: null, tools: [] }]);
  const { draft, live } = await import("../../packages/web/src/saved/members.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  const findings = await import("../../packages/web/src/draft/findings.js");
  for (const store of [draft, live, settings, findings.followingCheck]) {
    store.subscribe(() => undefined);
  }
  await vi.waitFor(() => {
    expect([draft.snapshot().value?.tasks.size, settings.snapshot().value?.connections.length]).toEqual([0, 1]);
  }, 10_000);
  const { linkedNow } = await import("../../packages/web/src/tasks/linked.js");
  return { linked: linkedNow, findings, draft, live, via };
}

/** Create a task as the dialog does, and open it once the draft has it. */
async function createdTask(name: string, newSet = "default") {
  const { saveToDraft } = await import("../../packages/web/src/draft/save.js");
  const { sessionOf } = await import("../../packages/web/src/draft/session.js");
  const { draft } = await import("../../packages/web/src/saved/members.js");
  const { newTask } = await import("../../packages/web/src/tasks/create/new.js");
  const whole = newSet === "default" ? name : newSet + "/" + name;
  const saved = await saveToDraft("create-task", {
    edits: newTask(crypto.randomUUID(), { name, set: { newName: newSet } }, "typescript"),
    versions: [],
  });
  expect(saved).toMatchObject({ state: "completed" });
  return vi.waitFor(() => {
    const task = [...(draft.snapshot().value?.tasks.values() ?? [])].find(each => each.name === whole);
    return sessionOf(task ?? expect.fail("The draft does not have " + name));
  }, 10_000);
}

test(
  "a task is created, its fault is shown and corrected, and tools are granted, pinned and removed",
  { timeout: 90_000 },
  async () => {
    const { linked, findings, draft } = await openedTasks();
    const { withGrants, withoutGrants } = await import("../../packages/web/src/task/grant-tool/grant.js");
    const { readTools } = await import("../../packages/web/src/task/grant-tool/tools.js");
    const { useMayCall } = await import("../../packages/web/src/task/may-call/reads.js");
    await createdTask("triage", "letters");
    const session = await createdTask("greet");
    /** What the page shows of the check once that is of the task as it is typed. */
    const found = () =>
      vi.waitFor(() => {
        const Found = () => {
          const faults = findings.useFound(session.task.taskId, session.useSnapshot());
          const verdict = faults.found.state === "found" && faults.found.report.verdict;
          return JSON.stringify([verdict, findings.errorsOf(faults.found, "source")]);
        };
        const html = markup(Found, {});
        expect(html).not.toContain("false");
        return JSON.parse(html.replaceAll("&quot;", '"').replaceAll("&#x27;", "'")) as unknown;
      }, 30_000);

    const { source } = session.snapshot().edits.mine.values;
    session.edit({ source: source.replace("return {};", 'const count: number = "one";\n  return {};') });
    await expect(found()).resolves.toEqual(["invalid", "Line 4: Type 'string' is not assignable to type 'number'."]);
    session.edit({ source });
    await expect(found()).resolves.toEqual(["valid", null]);

    /** What the page shows of what the task may call, by the tools as they were read last. */
    const mayCall = () => {
      const { values } = session.snapshot().edits.mine;
      const shown: ReturnType<typeof useMayCall>[] = [];
      const MayCall = () => {
        const { found } = findings.useFound(session.task.taskId, session.useSnapshot());
        shown.push(useMayCall({ session, values, linked: linked(), faults: { found } } as unknown as TaskView));
        return null;
      };
      markup(MayCall, {});
      return shown[0] ?? expect.fail("Nothing is shown");
    };
    const boxes = () => mayCall().boxes.map(({ set, line }) => [set.name, line.map(({ text }) => text).join(", ")]);
    const rowOf = (name: string) =>
      mayCall().rows.find(({ target }) => target === name) ?? expect.fail("There is no " + name);
    const savedTools = async () => {
      await draft.refresh();
      return draft.snapshot().value?.tasks.get(session.task.taskId)?.tools;
    };
    const names = ["letters/triage", "mail/send", "kv/get"];
    const rows = await vi.waitFor(async () => {
      await readTools();
      return names.map(rowOf);
    }, 10_000);

    const { taskId } = session.task;
    session.edit({ tools: withGrants([], rows, taskId) });
    await expect(session.save()).resolves.toBe(true);
    await expect(found()).resolves.toEqual(["valid", null]);
    const [triage, send, get] = rows.map(({ leadsTo: target }) => ({ target }));
    const granted = [
      { ...triage, alias: "triage" },
      { ...send, alias: "send" },
      { ...get, alias: "get", with: { namespace: taskId } },
    ];
    await expect(savedTools()).resolves.toEqual(granted);

    const pinned = (withText: string) =>
      session.snapshot().edits.mine.values.tools.map(tool => (tool.alias === "send" ? { ...tool, withText } : tool));
    session.edit({ tools: pinned('{"nobody":') });
    await expect(session.save()).resolves.toBe(false);
    expect(boxes()[1]).toEqual(["mail", "1 write, 1 pinned text is no JSON"]);
    session.edit({ tools: pinned('{"nobody": 1}') });
    await expect(session.save()).resolves.toBe(true);
    await expect(found()).resolves.toEqual(["invalid", null]);
    expect(boxes()[1]).toEqual(["mail", "1 write, 1 needs a correction"]);
    expect(rowOf("mail/send").fault?.pinned).toContain("fixed arguments");

    session.edit({
      tools: withoutGrants(session.snapshot().edits.mine.values.tools, [rowOf("mail/send").tool?.alias]),
    });
    await expect(session.save()).resolves.toBe(true);
    await expect(found()).resolves.toEqual(["valid", null]);
    await expect(savedTools()).resolves.toEqual([granted[0], granted[2]]);
    expect(mayCall().others.map(({ set }) => set.name)).toEqual(["mail"]);
  },
);

test("a task, a grant of it and a new case of it, typed together, are all saved by one flush", async () => {
  await openedTasks();
  const { inTurn, saveToDraft } = await import("../../packages/web/src/draft/save.js");
  const { draft } = await import("../../packages/web/src/saved/members.js");
  const { flush, setPending } = await import("../../packages/web/src/saved/pending.js");
  const called = await createdTask("called");
  const caller = await createdTask("caller");
  const { taskId } = called.task;
  called.edit({ description: "Typed" });
  caller.edit({ tools: [{ alias: "called", target: { kind: "task", id: taskId } }] });
  const saveCase = () => {
    const edits = [{ op: "createCase" as const, taskId, name: "one", inputText: "{}" }];
    return saveToDraft("case", { edits, versions: [] });
  };
  const takeBack = setPending("case", async () => {
    const saved = await inTurn("case", saveCase);
    if (saved?.state === "completed") {
      takeBack();
    }
  });
  await expect(flush()).resolves.toBe(true);
  await draft.refresh();
  const { tasks } = draft.snapshot().value ?? expect.fail("The draft is not read");
  expect(tasks.get(taskId)?.description).toBe("Typed");
  expect(tasks.get(caller.task.taskId)?.tools).toMatchObject([{ target: { id: taskId } }]);
  await vi.waitFor(() => {
    expect(draft.snapshot().value?.cases).toMatchObject([{ name: "one" }]);
  }, 10_000);
}, 60_000);

test("a published task is renamed into a new set, which is renamed too, and there is nothing to publish", async () => {
  vi.stubGlobal("location", { hash: "#tasks" });
  const { live, via } = await openedTasks();
  // The editor on the page of a task asks what the browser can do as it is loaded.
  vi.stubGlobal("document", { visibilityState: "visible", documentElement: { style: {} } });
  vi.stubGlobal("localStorage", { getItem: () => null });
  const { TasksView } = await import("../../packages/web/src/tasks/view.js");
  const { labelAction, placeEdits, saveLabels } = await import("../../packages/web/src/tasks/rename/save.js");
  const { DraftReview } = await import("../../packages/web/src/review/view.js");
  const { showReview } = await import("../../packages/web/src/review/opened/follow.js");
  const { task } = await createdTask("greet");
  const { taskId } = task;
  await published(via);
  const now = () => live.snapshot().value?.tasks.get(taskId);
  const shown = (at: { readonly task?: string; readonly set?: string }) =>
    textOf(markup(TasksView, { active: true, at: { view: "tasks", ...at } }));
  await vi.waitFor(() => {
    expect(now()?.name).toBe("greet");
  }, 10_000);

  const edits = placeEdits(task, { name: "welcome", set: { newName: "letters" } });
  await expect(saveLabels(labelAction(taskId), edits)).resolves.toBe("saved");
  await vi.waitFor(() => {
    expect(shown({ task: taskId })).toContain("Tasks / letters / welcome welcome TypeScript Published Rename");
    expect(now()?.name).toBe("letters/welcome");
  }, 10_000);
  await showReview(null);
  expect(textOf(markup(DraftReview, {}))).toContain("Nothing to publish");

  const setId = now()?.setId ?? expect.fail("The task is in no set");
  const renamed = [{ op: "renameSet" as const, setId, name: "mail" }];
  await expect(saveLabels(labelAction(setId), renamed)).resolves.toBe("saved");
  await vi.waitFor(() => {
    expect(shown({ set: setId })).toMatch(/All tasks 1 .*mail 1 .*Set mail Rename set .*welcome .*mail TypeScript/);
  }, 10_000);
  const deleted = await saveLabels(labelAction(setId), [{ op: "deleteSet", setId }]);
  expect(deleted).toEqual({ refusal: "Something is in the set by now, so it was not deleted." });
}, 60_000);
