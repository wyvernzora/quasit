import { expect, test, vi } from "vitest";

import { runSandbox } from "@quasit/driver-typescript";

test("ESM top-level await, JSON copies and concurrent calls completing in reverse order", async () => {
  const first = Promise.withResolvers<string>();
  const input = { nested: [null, false, 2, "a\u0000b"], value: 1 };
  const seen: number[] = [];
  const result = runSandbox({
    source: `
      const two = await Promise.resolve(2);
      export default async (input, {tools}) => {
        input.value = two;
        const replies = await Promise.all([tools.read(input), tools.read(input)]);
        return { input, replies };
      }`,
    input,
    tools: {
      read(args) {
        seen.push(Number(args.value));
        args.value = 3;
        if (seen.length === 1) {
          return first.promise;
        }
        return "second";
      },
    },
  });
  await vi.waitFor(() => {
    expect(seen).toEqual([2, 2]);
  });
  first.resolve("first");
  await expect(result).resolves.toEqual({ input: { ...input, value: 2 }, replies: ["first", "second"] });
  expect(input.value).toBe(1);
});

test("a zero keeps its sign in the input, a call, its reply and the output", async () => {
  const zeros = { negative: -0, listed: [0, -0], positive: 0 };
  const seen: unknown[] = [];
  const result = await runSandbox({
    source: `export default async (input, { tools }) => {
      const reply = await tools.echo(input);
      return { input, reply, read: [input.negative, reply.negative, input.positive].map(zero => 1 / zero < 0) };
    }`,
    input: zeros,
    tools: {
      echo(args) {
        seen.push(args);
        return args;
      },
    },
  });
  // Vitest's equality tells -0 from 0.
  expect(result).toEqual({ input: zeros, reply: zeros, read: [true, true, false] });
  expect(seen).toEqual([zeros]);
});

test("only the supplied aliases are visible and host exceptions stay private", async () => {
  const result = runSandbox({
    source: `export default async (_, { tools }) => {
      try { await tools.fail({}); }
      catch (e) { return [Object.keys(tools), Object.getPrototypeOf(tools), e.message, e.stack]; }
    }`,
    input: {},
    tools: {
      fail() {
        throw new Error("host secret");
      },
    },
  });
  await expect(result).resolves.toEqual([["fail"], null, "Tool failed", expect.not.stringContaining("host secret")]);
});

test("JSON intrinsics are captured before module evaluation", async () => {
  const result = runSandbox({
    source: `
      JSON.parse = JSON.stringify = () => "fake";
      Object.prototype.toJSON = () => "fake";
      export default (input, {tools}) => tools.echo(input)`,
    input: { ["__proto__"]: ["real"] },
    tools: { echo: args => args },
  });
  await expect(result).resolves.toEqual({ ["__proto__"]: ["real"] });
});

test.each(["undefined", "NaN", "1n", "new Map()", "[,1]", "{ get a(){ return 2; } }", "{ x: () => 1 }"])(
  "rejects non-JSON guest output %s",
  async expression => {
    const result = runSandbox({ source: `export default () => (${expression})`, input: {} });
    await expect(result).rejects.toMatchObject({ code: "execution" });
  },
);

test("invalid tool arguments and replies cannot cross the bridge", async () => {
  const read = vi.fn(() => ({ amount: Infinity }));
  for (const [arg, code] of [
    ["[]", "bridge"],
    ["{x: undefined}", "execution"],
    ["{}", "bridge"],
  ] as const) {
    const result = runSandbox({
      source: `export default (_, {tools}) => tools.read(${arg})`,
      input: {},
      tools: { read },
    });
    await expect(result).rejects.toMatchObject({ code });
  }
  expect(read).toHaveBeenCalledTimes(1);
});

test("maxCalls refuses a queued call past it with limit before it reaches the tool", async () => {
  const send = vi.fn(() => null);
  const source = "export default (_, {tools}) => { for (let i = 0; i < 4; i++) tools.send({}); return true; }";
  const result = runSandbox({ source, input: {}, tools: { send }, limits: { maxCalls: 3 } });
  await expect(result).rejects.toMatchObject({ code: "limit" });
  expect(send).toHaveBeenCalledTimes(3);
});

test("without maxCalls 200 calls succeed", async () => {
  const send = vi.fn(() => null);
  const result = runSandbox({
    source: "export default (_, {tools}) => Promise.all(Array.from({ length: 200 }, () => tools.send({})))",
    input: {},
    tools: { send },
  });
  await expect(result).resolves.toHaveLength(200);
  expect(send).toHaveBeenCalledTimes(200);
});

test("rejects an oversized message", async () => {
  const source = "export default (_, {tools}) => tools.send({ text: 'x'.repeat(1048576) })";
  const result = runSandbox({ source, input: {}, tools: { send: () => null } });
  await expect(result).rejects.toMatchObject({ code: "limit" });
});

test.each(["arguments", "replies"])("enforces the independent 4 MiB total for tool %s", async direction => {
  // Each full message is exactly 1 MiB, including its JSON framing.
  const payload = "x".repeat(1024 * 1024 - 2);
  let calls = 0;
  const result = runSandbox({
    source: `export default async (direction, {tools}) => {
      const large = {x: "x".repeat(1024 * 1024 - 8)};
      for (let i = 0; i < 4; i++) await tools.send(direction === "arguments" ? large : {});
      return tools.send({});
    }`,
    input: direction,
    tools: {
      send() {
        calls++;
        return direction === "replies" ? payload : null;
      },
    },
    limits: { cpuMs: 3000, memoryBytes: 32 * 1024 * 1024 },
  });
  await expect(result).rejects.toMatchObject({ code: "limit" });
  expect(calls).toBe(direction === "arguments" ? 4 : 5);
});

test.each(["arguments", "replies"])("maxToolBytes sets the total for tool %s", async direction => {
  const payload = "x".repeat(1024 * 1024 - 2);
  const send = vi.fn(() => (direction === "replies" ? payload : null));
  const result = runSandbox({
    source: `export default async (direction, {tools}) => {
      const large = {x: "x".repeat(1024 * 1024 - 8)};
      for (let i = 0; i < 5; i++) await tools.send(direction === "arguments" ? large : {});
      return true;
    }`,
    input: direction,
    tools: { send },
    limits: { cpuMs: 3000, memoryBytes: 32 * 1024 * 1024, maxToolBytes: 5 * 1024 * 1024 },
  });
  await expect(result).resolves.toBe(true);
  expect(send).toHaveBeenCalledTimes(5);
});

test("single-message capacity failures include source, input, UTF-8 guest output and host replies", async () => {
  const large = "夏".repeat(350000);
  const source = "export default (_, {tools}) => tools.read({})";
  for (const options of [
    { source: large, input: {} },
    { source, input: large },
    { source: "export default () => '夏'.repeat(350000)", input: {} },
    { source, input: {}, tools: { read: () => large } },
  ]) {
    await expect(runSandbox(options)).rejects.toMatchObject({ code: "limit" });
  }
});

test("JSON nesting above the fixed depth is a capacity failure", async () => {
  const source = "export default n => { let value = 0; while (n--) value = [value]; return value; }";
  await expect(runSandbox({ source, input: 64 })).resolves.toBeInstanceOf(Array);
  await expect(runSandbox({ source, input: 65 })).rejects.toMatchObject({ code: "limit" });
});

test("a call deep in the guest's recursion still sends an argument nested near the depth limit", async () => {
  // The encoder runs on the guest's stack, one frame per level of the value.
  const source = `export default async (_, { tools }) => {
    let deep = 0;
    for (let i = 0; i < 63; i++) { deep = [deep]; }
    const recurse = n => (n === 0 ? tools.read({ deep }) : recurse(n - 1));
    await recurse(3975);
    return { ok: true };
  };`;
  await expect(runSandbox({ source, input: {}, tools: { read: () => ({}) } })).resolves.toEqual({ ok: true });
});

test("malformed tool records fail before guest code runs", async () => {
  for (const tools of [null, [], { bad: 1 }, { " ": () => true }]) {
    // @ts-expect-error Exercise JavaScript callers outside the declared contract.
    const result = runSandbox({ source: "export default () => 1", input: {}, tools });
    await expect(result).rejects.toMatchObject({ code: "invalid" });
  }
});

test("guest catch handles local encoding errors but cannot recover an invalid host reply", async () => {
  const read = vi.fn(() => Infinity);
  const invoke = (arg: string) =>
    runSandbox({
      source: `export default async (_, {tools}) => {
        try { return await tools.read(${arg}); }
        catch { return "caught"; }
      }`,
      input: {},
      tools: { read },
    });
  await expect(invoke("{x: undefined}")).resolves.toBe("caught");
  expect(read).not.toHaveBeenCalled();
  await expect(invoke("{}")).rejects.toMatchObject({ code: "bridge" });
  expect(read).toHaveBeenCalledTimes(1);
});
