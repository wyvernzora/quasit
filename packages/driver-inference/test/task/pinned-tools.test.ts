import { expect, test, vi } from "vitest";
import {
  fauxAssistantMessage as message,
  fauxToolCall as call,
  getCurrentTools,
  type Context,
} from "@earendil-works/pi-ai";

import { codes, type HostTool } from "@quasit/core";

import { evaluatorFor } from "../support/evaluation.js";
import { setup } from "../support/fixture.js";
import { answer, classifier, query, submit } from "../support/classifier.js";

// Extra properties are allowed, so a call that sends the pinned key passes the driver and reaches the engine.
const storage = {
  type: "object",
  properties: { namespace: { type: "string" }, key: { type: "string" } },
  required: ["namespace", "key"],
};
const contract = { name: "storage/get", description: "Read a value", input: storage, output: { type: "object" } };
const note = { alias: "get_note", target: contract.name, with: { namespace: "notes" } };

test("the model sees a pinned tool without its pinned key and gets a refused call back as an error", async () => {
  const { provider, runtime } = await setup();
  const execute = vi.fn<HostTool["execute"]>(() => Promise.resolve({ value: 1 }));
  const task = { ...classifier, manifest: { ...classifier.manifest, tools: [note] } };
  const { evaluate } = evaluatorFor(runtime, [task], [{ contract, execute }], { policy: () => true });
  const contexts: Context[] = [];
  const respond = (reply: ReturnType<typeof message>) => (context: Context) => {
    contexts.push(context);
    return reply;
  };
  provider.setResponses([
    respond(message(call(note.alias, { key: "a" }))),
    respond(message(call(note.alias, { key: "b", namespace: "other" }))),
    respond(submit()),
  ]);
  await expect(evaluate("classify", query)).resolves.toEqual(answer);
  const declared = getCurrentTools(contexts[0]?.messages ?? []).find(item => item.name === note.alias);
  expect(declared).toStrictEqual({
    name: note.alias,
    description: contract.description,
    parameters: { type: "object", properties: { key: { type: "string" } }, required: ["key"] },
  });
  expect(execute).toHaveBeenCalledExactlyOnceWith({ key: "a", namespace: "notes" }, expect.any(AbortSignal));
  expect(contexts[1]?.messages.at(-1)).toMatchObject({ role: "toolResult", toolName: note.alias, isError: false });
  const refused = contexts[2]?.messages.at(-1);
  expect(refused).toMatchObject({ role: "toolResult", toolName: note.alias, isError: true });
  expect(JSON.stringify(refused)).toContain(`Tool failed (${codes.invalid}).`);
});
