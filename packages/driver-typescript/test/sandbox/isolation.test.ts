import { expect, test } from "vitest";

import { runSandbox } from "@quasit/driver-typescript";

test("no host globals, randomness or unsupported promise combinators", async () => {
  const result = runSandbox({
    input: [
      "process",
      "require",
      "module",
      "Buffer",
      "fetch",
      "WebSocket",
      "XMLHttpRequest",
      "Deno",
      "Bun",
      "console",
      "Worker",
      "WebAssembly",
      "crypto",
      "setTimeout",
      "call",
    ],
    source: `export default names => {
      const exposed = names.filter(name => name in globalThis);
      if ('random' in Math || 'race' in Promise || 'any' in Promise) exposed.push('unsupported');
      if (Function("return typeof process")() !== "undefined") exposed.push("process");
      return exposed;
    }`,
  });
  await expect(result).resolves.toEqual([]);
});

test.each([
  'import fs from "node:fs"; export default () => true',
  'export default () => import("node:child_process").then(() => true)',
  'export default () => import("https://example.org/mod.js").then(() => true)',
  'export default () => import("file:///etc/passwd").then(() => true)',
  'export default () => import("./worker.js").then(() => true)',
])("cannot load modules via %s", async source => {
  await expect(runSandbox({ source, input: {} })).rejects.toMatchObject({ code: "execution" });
});

test("overlapping and subsequent invocations have separate globals, prototypes and callbacks", async () => {
  const both = Promise.withResolvers<null>();
  let count = 0;
  const invoke = (name: string) =>
    runSandbox({
      source: `export default async (name, {tools}) => {
      if ("tag" in globalThis || "marker" in {}) throw Error("reused");
      globalThis.tag = Object.prototype.marker = name;
      const owner = await tools.sync({});
      return [globalThis.tag, ({}).marker, owner];
    }`,
      input: name,
      tools: {
        async sync() {
          if (++count === 2) {
            both.resolve(null);
          }
          await both.promise;
          return name;
        },
      },
    });
  await expect(Promise.all([invoke("A"), invoke("B")])).resolves.toEqual([
    ["A", "A", "A"],
    ["B", "B", "B"],
  ]);
  await expect(invoke("C")).resolves.toEqual(["C", "C", "C"]);
});
