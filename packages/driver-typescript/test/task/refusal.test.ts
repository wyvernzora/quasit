import { Parser } from "acorn";
import { expect, it, onTestFinished, vi } from "vitest";

import { TaskRefusal } from "@quasit/core";
import { typescriptTask } from "@quasit/driver-typescript";

function refusalOf(source: string) {
  try {
    typescriptTask.prepare({})(source);
  } catch (error) {
    return error;
  }
  throw new Error("Not refused");
}

it.each([
  ["export default () => {", "TS1005", "'}' expected.", { line: 1, column: 23 }],
  ["\nexport default () => import('node:fs')", "not_self_contained", undefined, { line: 2, column: 22 }],
  ["import 'node:fs'; export default () => 1", "not_self_contained", undefined, {}],
  ["export default 123", "no_default_function", undefined, {}],
  ["export default () => 1; export default () => 2;", "invalid_module", "Duplicate export 'default'", {}],
])("a mistake in a module is a refusal of its source: %s", (source, reason, explanation, position) => {
  const refusal = refusalOf(source);
  expect(refusal).toBeInstanceOf(TaskRefusal);
  const { problem } = refusal as TaskRefusal;
  expect(problem).toEqual({ field: "source", reason, ...(explanation && { explanation }), ...position });
});

it.each([
  ["const own = 1; const own = 2;", "Identifier 'own' has already been declared"],
  ["export default () => /(own[/]'/", "Invalid regular expression: /(own[/]'/: Unterminated group"],
])(
  "says in full why a module does not load, without the position in what it compiles to: %s",
  (source, explanation) => {
    const { message, problem } = refusalOf(source) as TaskRefusal;
    expect(message).toMatch(/ \(\d+:\d+\)$/);
    expect(problem.explanation).toBe(explanation);
  },
);

it("a failure of the compiler itself is not a refusal", () => {
  expect(refusalOf("export default () => " + "(".repeat(20_000) + "1" + ")".repeat(20_000))).not.toBeInstanceOf(
    TaskRefusal,
  );
});

/** Calls it with the least stack on which it does more than overflow. */
function atEndOfStack(call: () => unknown): unknown {
  try {
    return atEndOfStack(call);
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    return call();
  }
}

it("an overflow that the parser reports as an error of syntax is not a refusal", () => {
  const prototype = Parser.prototype as unknown as { parse: () => unknown };
  const { parse } = prototype;
  const spy = vi.spyOn(prototype, "parse").mockImplementation(function (this: unknown) {
    return atEndOfStack(() => parse.call(this));
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
  const error = refusalOf("export default () => " + "[".repeat(100) + "]".repeat(100));
  expect((error as Error).message).toMatch(/^Not enough stack space to parse input \(\d+:\d+\)$/);
  expect(error).not.toBeInstanceOf(TaskRefusal);
});
