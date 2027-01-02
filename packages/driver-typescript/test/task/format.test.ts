import { expect, it } from "vitest";

import { typescriptTask } from "@quasit/driver-typescript";

const prepare = (source: string) => typescriptTask.prepare({})(source);

it("prepares one self-contained ESM module without evaluating it", () => {
  const { version, payload } = prepare(`
    throw new Error("must never run during loading");
    interface Ticket { id: string }
    interface Context { tools: { getTicket(input: Ticket): Promise<Ticket> } }
    export default async function route(input: Ticket, { tools }: Context) {
      return tools.getTicket(input);
    }
  `);
  expect(version).toBe(1);
  expect(payload.source).toContain("throw new Error");
  expect(payload.source).toContain("export default async function route(input, { tools })");
  expect(payload.source).not.toContain("interface");
});

it("accepts a local function that is exported as the default", () => {
  const source = "const run = (input: object) => input; export { run as default }";
  expect(prepare(source).payload.source).toContain("run");
});

it.each([
  ["export default function* bad() {}", /default-export/],
  ["import 'node:fs'; export default () => 1", /self-contained/],
  ["export * from '../outside'; export default () => 1", /self-contained/],
])("rejects invalid modules before dispatch: %s", (source, problem) => {
  expect(() => prepare(source)).toThrow(problem);
});
