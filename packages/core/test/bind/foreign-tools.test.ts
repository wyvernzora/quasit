import { expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  type HostTool,
  type Invocation,
  type JsonObject,
  type TaskManifest,
  type TaskRevision,
  type TaskDriver,
} from "@quasit/core";

const id = { type: "object", properties: { id: { type: "integer" } }, required: ["id"], additionalProperties: false };
const input = {
  type: "object",
  $defs: { id: { type: "integer", minimum: 1 } },
  properties: { target: { anyOf: [{ $ref: "#/$defs/id" }, { type: "string", pattern: "^ord-" }] } },
  required: ["target"],
  additionalProperties: false,
};
const output = {
  type: "object",
  definitions: { status: { enum: ["open", "closed"] } },
  properties: { status: { $ref: "#/definitions/status" }, note: { anyOf: [{ type: "string" }, { type: "null" }] } },
  required: ["status"],
  additionalProperties: false,
};
const contract = { name: "tickets/search", description: "Search tickets", input, output };
const lookup = { alias: "lookup", target: contract.name };

function task(manifest: Partial<TaskManifest> = {}): TaskRevision {
  return {
    revision: "v1",
    manifest: {
      name: "root",
      description: "root",
      driver: "fake",
      input: id,
      output: id,
      tools: [lookup],
      ...manifest,
    },
    artifact: { version: 1, payload: {} },
  };
}

function driver(run: (invocation: Invocation) => Promise<JsonObject>) {
  const open = vi.fn<TaskDriver["open"]>((_artifact, _contract, invocation) =>
    Promise.resolve({ run: () => run(invocation), dispose: () => Promise.resolve() }),
  );
  return { open, versions: [1], close: () => Promise.resolve() };
}

async function invoke(revision: TaskRevision, tools: HostTool[], fake: TaskDriver) {
  const engine = createEngine({ tasks: inMemoryCatalog([revision]), drivers: { fake }, tools, policy: () => true });
  try {
    return await engine.invoke("root", { id: 1 });
  } finally {
    await engine.close();
  }
}

it("binds a foreign host tool and validates its arguments and result against the full schemas", async () => {
  const execute = vi
    .fn<HostTool["execute"]>()
    .mockResolvedValueOnce({ status: "open", note: null })
    .mockResolvedValueOnce({ status: "pending" });
  const fake = driver(async ({ call, tools }) => {
    expect(tools).toEqual([
      { name: "lookup", description: contract.description, input, output, schemaTier: "foreign" },
    ]);
    for (const args of [{ target: "7" }, { target: 0 }, { target: 7, extra: true }]) {
      await expect(call("lookup", args)).rejects.toMatchObject({
        code: codes.invalid,
        message: "Invalid arguments for lookup",
      });
    }
    expect(execute).not.toHaveBeenCalled();
    await expect(call("lookup", { target: 7 })).resolves.toEqual({ status: "open", note: null });
    await expect(call("lookup", { target: "ord-7" })).rejects.toMatchObject({
      code: codes.invalid,
      message: "Invalid result from lookup",
    });
    return { id: 1 };
  });
  await expect(invoke(task(), [{ contract, schemaTier: "foreign", execute }], fake)).resolves.toMatchObject({
    output: { id: 1 },
  });
  expect(execute.mock.calls.map(([args]) => args)).toEqual([{ target: 7 }, { target: "ord-7" }]);
});

it("keeps manifests and undeclared host tools on the strict subset", async () => {
  const execute = vi.fn<HostTool["execute"]>(() => Promise.resolve({ status: "open" }));
  const fake = driver(() => Promise.resolve({ id: 1 }));
  const foreign = { contract, schemaTier: "foreign" as const, execute };
  const manifest = { input, output, tools: [], schemaTier: "foreign" } as Partial<TaskManifest>;
  await expect(invoke(task(manifest), [], fake)).rejects.toMatchObject({ code: codes.invalid });
  await expect(invoke(task({ tools: [], input: { ...id, $defs: {} } }), [foreign], fake)).rejects.toMatchObject({
    code: codes.invalid,
  });
  for (const schemaTier of [undefined, "strict" as const]) {
    await expect(
      invoke(task(), [{ contract, execute, ...(schemaTier && { schemaTier }) }], fake),
    ).rejects.toMatchObject({
      code: codes.invalid,
    });
  }
  expect(fake.open).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
});
