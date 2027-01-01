import { onTestFinished, vi } from "vitest";

import { TaskPreparer } from "../../../dist/saved/prepare/worker/preparer.js";
import { openSavedChecks } from "../../../src/saved/check/open.js";
import type { ConnectionAnswer } from "../../../src/saved/check/read/contracts.js";
import { saveContextOf } from "../../../src/saved/check/rules.js";
import type { CheckSubject } from "../../../src/saved/check/subject.js";
import { saveDraft } from "../../../src/saved/save/save.js";
import type { Saving } from "../../../src/saved/save/selection.js";
import type { decisions } from "../durable/decisions.js";
import { completed, type SavedWorkspace } from "../durable/saves.js";

import { checkingWorkspace } from "./checking.js";
import { throughDecisions } from "./preparations.js";
import { answering } from "./stored-checks.js";

/** Bytes that a statement got, such as a version or a product. */
interface ReadBytes {
  readonly statement: string;
  readonly bytes: number;
}

const bytesIn = (rows: readonly unknown[]) =>
  rows
    .flatMap(row => Object.values(row as Record<string, unknown>))
    .reduce<number>((sum, value) => sum + (value instanceof Uint8Array ? value.byteLength : 0), 0);

/**
 * An installation whose saves are checked by the real checker, in a process of its own. `checked` is called after each
 * answer of the checker, before anything is decided about it.
 */
export async function openedWorkspace(
  url: string,
  opening: Pick<ReturnType<typeof decisions>, "openStores">,
  answers?: Readonly<Record<string, ConnectionAnswer>>,
) {
  const workspace = await checkingWorkspace(url, opening);
  const { rules } = workspace;
  const preparer = new TaskPreparer();
  onTestFinished(() => preparer.close());
  const failures: unknown[] = [];
  const read: ReadBytes[] = [];
  const hooks: { begun?: () => void; checked?: (subject: CheckSubject) => Promise<unknown> } = {};
  const tasks = {
    prepare: vi.fn(preparer.prepare.bind(preparer)),
    check: async (...job: Parameters<TaskPreparer["check"]>) => {
      const running = preparer.check(...job);
      hooks.begun?.();
      const result = await running;
      await hooks.checked?.(job[0].subject);
      return result;
    },
  };

  /** The checks of the server with these stores, and its saves. */
  const open = (stores: Saving) => {
    const { decide, reads } = throughDecisions(stores, async (send, text, values) => {
      const answer = await send(text, values);
      read.push({ statement: text, bytes: bytesIn(answer.rows) });
      return answer;
    });
    const watched = {
      query: async (...sent: Parameters<typeof reads.query>) => {
        const answer = await reads.query(...sent);
        read.push({ statement: sent[0], bytes: bytesIn(answer.rows) });
        return answer;
      },
    };
    const onFailure = (cause: unknown) => failures.push(cause);
    const checks = openSavedChecks({ decide, reads: watched, rules, tasks, contracts: answering(answers), onFailure });
    onTestFinished(() => {
      void checks.close();
    });
    const saving = { ...stores, contextOf: saveContextOf(rules), onSaved: () => void checks.draft.wake() };
    const save = async (...sent: Parameters<SavedWorkspace["command"]>) =>
      completed(await saveDraft(saving, await workspace.command(...sent)));
    return { ...checks, save };
  };

  return {
    ...workspace,
    open,
    hooks,
    failures,
    prepare: tasks.prepare,
    closePreparer: () => preparer.close(),
    /** What was read since it was asked last. */
    bytesRead: () => read.splice(0),
    /** Resolves once the draft waits for no check. */
    settled: () =>
      vi.waitFor(
        async () => {
          if (await workspace.pendingCheck()) {
            throw new Error("The draft still waits for its check");
          }
        },
        { timeout: 50_000, interval: 20 },
      ),
  };
}
