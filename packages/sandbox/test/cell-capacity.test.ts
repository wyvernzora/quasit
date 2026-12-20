import { expect, test, vi } from "vitest";

import { codes, type HostTool, type JsonObject } from "@quasit/core";
import { createTypeScriptRuntime } from "@quasit/sandbox";

import { cell, contract, engineFor, lookup } from "./cells.js";

const mib = 1024 * 1024;
const limits = { maxToolCalls: 200, maxBytes: 16 * mib };
const object = { type: "object" };

function setup(body: string, reply: JsonObject = {}) {
  const source = `export default async (input, {tools}) => { ${body} }`;
  const root = cell("root", source, { tools: [lookup], limits });
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue(reply);
  const host = { contract: { ...contract, input: object, output: object }, execute };
  const runtime = createTypeScriptRuntime({ cpuMs: 3000, memoryBytes: 32 * mib });
  return { engine: engineFor([root], [host], runtime), execute };
}

test("the 129th call exceeds the sandbox limit even when the invocation allows 200", async () => {
  const { engine, execute } = setup("for (let i = 0; i < 129; i++) await tools.read({}); return {};");
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.limit });
  expect(execute).toHaveBeenCalledTimes(128);
});

test.each(["arguments", "replies"])(
  "the 4 MiB sandbox budget for %s survives a larger invocation budget",
  async direction => {
    const large = { x: "x".repeat(mib - 8) };
    const { engine, execute } = setup(
      "for (let i = 0; i < 4; i++) await tools.read(input); return tools.read({});",
      direction === "replies" ? large : {},
    );
    await expect(engine.invoke("root", direction === "arguments" ? large : {})).rejects.toMatchObject({
      code: codes.limit,
    });
    expect(execute).toHaveBeenCalledTimes(direction === "arguments" ? 4 : 5);
  },
);

test("distinguishes oversized JSON messages from malformed tool arguments", async () => {
  const large = { x: "夏".repeat(350000) };
  const { engine, execute } = setup(
    `
    if (input.invalid) return tools.read([]);
    if (input.reply) return tools.read({});
    const payload = { x: "x".repeat(1048576), tail: 1 };
    return input.output ? payload : tools.read(payload);
  `,
    large,
  );
  await expect(engine.invoke("root", { invalid: true })).rejects.toMatchObject({ code: codes.invalid });
  for (const input of [large, {}, { output: true }, { reply: true }])
    await expect(engine.invoke("root", input)).rejects.toMatchObject({ code: codes.limit });
  expect(execute).toHaveBeenCalledTimes(1);
});
