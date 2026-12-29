import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call, type Context } from "@earendil-works/pi-ai";

import { type HostTool, inMemoryCatalog } from "@quasit/core";

import { answer, engineFor, lookup, query, read, reader, submit, withLookup } from "../support/engine.js";
import { setup } from "../support/fixture.js";
import { evaluate } from "../support/journal.js";

/** The policy tool, and the counts it was called with. */
function counter() {
  const ran: unknown[] = [];
  const execute: HostTool["execute"] = ({ count }) => {
    ran.push(count);
    return Promise.resolve({});
  };
  return { ran, tools: [{ contract: reader, execute }] };
}

test("a task whose model makes two calls in one message and another in the next is evaluated to its end", async () => {
  const { provider, runtime } = await setup();
  const lookUp = (count: number) => call(lookup.alias, { count });
  provider.setResponses([message([lookUp(1), lookUp(2)]), message(lookUp(3)), submit()]);
  const { ran, tools } = counter();
  const host = { tasks: inMemoryCatalog([withLookup]), drivers: { inference: runtime }, tools, policy: () => true };
  await expect(evaluate(host, "classify", query)).resolves.toEqual(answer);
  expect(ran).toEqual([1, 2, 3]);
});

test("a served task is given nothing to report to, and its call is answered", async () => {
  const { provider, runtime } = await setup();
  const last = vi.fn<(context: Context) => ReturnType<typeof submit>>(submit);
  provider.setResponses([read(), last]);
  const open = vi.spyOn(runtime, "open");
  const { ran, tools } = counter();
  const engine = engineFor(runtime, [withLookup], tools);
  await expect(engine.invoke("classify", query)).resolves.toMatchObject({ output: answer });
  expect(ran).toEqual([1]);
  expect(last.mock.calls[0]?.[0].messages.at(-1)).toMatchObject({ role: "toolResult", isError: false });
  expect(open.mock.calls[0]?.[2]).not.toHaveProperty("drained");
});
