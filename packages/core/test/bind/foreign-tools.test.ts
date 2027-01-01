import { expect, it, vi } from "vitest";

import {
  codes,
  type HostTool,
  type Invocation,
  type JsonObject,
  type TaskManifest,
  type TaskRevision,
} from "@quasit/core";

import { attempt, ending } from "../support/journal.js";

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

async function invoke(
  revision: TaskRevision,
  tools: HostTool[],
  root: (invocation: Invocation) => Promise<JsonObject>,
) {
  const world = { revisions: [revision], handlers: { root }, tools };
  const { result, settled, opened } = attempt(world, [], { input: { id: 1 } });
  const ended = await ending(result);
  await settled;
  return { ended, opened };
}

it("binds a foreign host tool and validates its arguments and result against the full schemas", async () => {
  const execute = vi
    .fn<HostTool["execute"]>()
    .mockResolvedValueOnce({ status: "open", note: null })
    .mockResolvedValueOnce({ status: "pending" });
  const root = async ({ call, tools }: Invocation) => {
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
  };
  const { ended } = await invoke(task(), [{ contract, schemaTier: "foreign", execute }], root);
  expect(ended).toEqual({ id: 1 });
  expect(execute.mock.calls.map(([args]) => args)).toEqual([{ target: 7 }, { target: "ord-7" }]);
});

it("keeps manifests and undeclared host tools on the strict subset", async () => {
  const execute = vi.fn<HostTool["execute"]>(() => Promise.resolve({ status: "open" }));
  const foreign = { contract, schemaTier: "foreign" as const, execute };
  const manifest = { input, output, tools: [], schemaTier: "foreign" } as Partial<TaskManifest>;
  const refused: [TaskRevision, HostTool[]][] = [
    [task(manifest), []],
    [task({ tools: [], input: { ...id, $defs: {} } }), [foreign]],
    [task(), [{ contract, execute }]],
    [task(), [{ contract, execute, schemaTier: "strict" }]],
  ];
  for (const [revision, tools] of refused) {
    const { ended, opened } = await invoke(revision, tools, () => Promise.resolve({ id: 1 }));
    expect(ended).toMatchObject({ code: codes.invalid });
    expect(opened).toEqual([]);
  }
  expect(execute).not.toHaveBeenCalled();
});
