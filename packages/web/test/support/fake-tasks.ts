import { vi } from "vitest";

import type { ListedTask } from "@quasit/api";

import type { TasksAnswer } from "../../src/tasks/entries.js";

/** A request for the tasks the fake server took and has not answered. */
export interface TasksRequest {
  /** The overlay it carries, none for Published's tasks. */
  readonly overlay?: Readonly<Record<string, string | null>>;
  readonly answer: (...paths: string[]) => void;
  readonly send: (answer: TasksAnswer) => void;
  readonly refuse: (status: number, code: string, message?: string) => void;
}

/** A task in the directory `path`, named by it. */
export const taskAt = (path: string): ListedTask => ({
  name: path.replace(/^tasks\//, ""),
  path,
  driver: "typescript",
  description: "",
  tools: [],
});

/** The answer that lists `tasks`, and the directories whose task does not load. */
export const answerOf = (tasks: ListedTask[], ...unloaded: TasksAnswer["unloaded"]): TasksAnswer => ({
  tasks,
  unloaded,
});

/** Have the requests for the tasks wait in the list returned, every other going to the `fetch` stubbed before. */
export function holdTasks() {
  const requests: TasksRequest[] = [];
  const others = globalThis.fetch;
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    if (path !== "/tasks") {
      return others(path, init);
    }
    const { promise, resolve } = Promise.withResolvers<Response>();
    const send = (answer: TasksAnswer) => {
      resolve(Response.json(answer));
    };
    requests.push({
      send,
      ...(init?.method === "POST" && (JSON.parse(init.body as string) as Pick<TasksRequest, "overlay">)),
      answer: (...paths) => {
        send(answerOf(paths.map(taskAt)));
      },
      refuse: (status, code, message) => {
        resolve(Response.json({ code, message }, { status }));
      },
    });
    return promise;
  });
  return requests;
}
