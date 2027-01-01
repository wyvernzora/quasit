import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { type HostTool, ReplayError } from "@quasit/core";

import { answer, lookup, query, read, reader, submit, withLookup } from "../support/classifier.js";
import { evaluatorFor } from "../support/evaluation.js";
import { setup } from "../support/fixture.js";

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
  await expect(evaluatorFor(runtime, [withLookup], tools).evaluate("classify", query)).resolves.toEqual(answer);
  expect(ran).toEqual([1, 2, 3]);
});

test("a model that asks for another call than the journal holds fails the run, and reads nothing of it", async () => {
  const { provider, runtime } = await setup();
  const first = counter();
  provider.setResponses([read(), submit()]);
  const recorded = evaluatorFor(runtime, [withLookup], first.tools).start("classify", query);
  await expect(recorded.result).resolves.toEqual(answer);
  const next = vi.fn(submit);
  provider.setResponses([message(call(lookup.alias, { count: 2 })), next]);
  const { ran, tools } = counter();
  const { result, settled } = evaluatorFor(runtime, [withLookup], tools).start("classify", query, {
    saved: recorded.records,
  });
  await expect(result).rejects.toThrow(ReplayError);
  await settled;
  expect(ran).toEqual([]);
  expect(next).not.toHaveBeenCalled();
});
