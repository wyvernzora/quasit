import { expect, it } from "vitest";

import { inMemoryRunStore, type JsonObject } from "@quasit/core";

import { objects } from "../support/nested.js";
import { testEngine } from "../support/served/engine.js";
import { type Handler, task } from "../support/test-run.js";

it("records the message of a call whose arguments nest too deeply without them, and the task goes on", async () => {
  const store = inMemoryRunStore();
  const message = (args: JsonObject) => ({
    role: "assistant" as const,
    content: [
      { type: "text" as const, text: "Calling" },
      { type: "toolCall" as const, id: "1", name: "tool", arguments: args },
    ],
    stopReason: "toolUse",
  });
  const root: Handler = invocation => {
    for (const levels of [256, 257, 100_000]) {
      invocation.recordMessage?.(message(objects(levels)));
    }
    return Promise.resolve({});
  };
  const { engine } = testEngine([task("root")], { root }, { history: { store, captureConversation: true } });
  const { runId } = await engine.invoke("root", {});
  const events = (await store.read(runId))?.events ?? [];
  const recorded = events.flatMap(event => (event.type === "message" ? [event.message] : []));
  const withoutArguments = message({});
  const malformed = {
    ...withoutArguments,
    content: [withoutArguments.content[0], { ...withoutArguments.content[1], malformed: true }],
  };
  expect(recorded).toEqual([message(objects(256)), malformed, malformed]);
});
