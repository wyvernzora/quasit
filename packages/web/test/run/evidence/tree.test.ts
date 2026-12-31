import { expect, it } from "vitest";

import type { InvocationNode, RunTree } from "../../../src/run/evidence/nodes.js";
import { RunTreePanel } from "../../../src/run/evidence/tree.js";
import { markup, textOf } from "../../support/markup.js";

const invocation = (path: string, more: Partial<InvocationNode> = {}): InvocationNode => ({
  ...{ kind: "invocation", path, name: "lookup", status: "succeeded", retries: [], children: [] },
  ...more,
});

const lost = { status: "unfinished", incomplete: true } as const;

const parallel = (missing: Partial<InvocationNode>) => [
  invocation("0/0", { callId: "call-a", ...missing }),
  invocation("0/1", { callId: "call-b", output: { value: { found: 3 } } }),
];

const treeText = (run: RunTree) => textOf(markup(RunTreePanel, { run }));

it("shows a call without an end beside its finished sibling, with totals that fall short", () => {
  const usage = { input: 10, complete: false };
  const text = treeText({
    ...{ status: "interrupted", incomplete: true, usage },
    calls: [invocation("0", { ...lost, usage, children: parallel(lost) })],
  });
  expect(text).toMatch(/Interrupted\s+Incomplete: evidence is missing/);
  expect(text).toMatch(/Tokens \(incomplete\) New input 10 .*Total —/);
  expect(text).toMatch(/0\/0, call-a\s+No recorded end\s+Incomplete: .* Output Nothing was recorded\./);
  expect(text).toMatch(/0\/1, call-b\s+Succeeded\s+Input/);
  expect(text.match(/Succeeded/g)).toHaveLength(1);

  const active = treeText({ status: "running", usage, calls: parallel({ status: "unfinished" }) });
  expect(active).toMatch(/0\/0, call-a\s+Running\s+Input/);
  expect(active).not.toContain("evidence is missing");
});

it("keeps every redacted payload out of the markup", () => {
  // The server sends no value with `redacted`. One that came along all the same must not reach the page.
  const redacted = Object.assign({ redacted: true } as const, { value: "secret" }) as { readonly redacted: true };
  const call = invocation("0", {
    ...{ status: "failed", error: "tool" },
    ...{ input: redacted, output: redacted, errorText: redacted },
    children: [
      { kind: "turn", index: 0, attempt: 0, messages: redacted },
      {
        ...{ kind: "turn", index: 1, attempt: 1 },
        messages: {
          value: [
            {
              role: "assistant",
              stopReason: "toolUse",
              content: [{ type: "toolCall", id: "call-a", name: "lookup", arguments: { q: 1 } }],
            },
          ],
        },
      },
    ],
  });
  const html = markup(RunTreePanel, { run: { status: "failed", error: "tool", calls: [call] } });
  expect(html).not.toContain("secret");
  const text = textOf(html);
  expect(text.match(/redacted/g)).toHaveLength(4);
  expect(text).toMatch(/Turn 1, request 1 redacted/);
  expect(text).toMatch(/Turn 2, request 2 assistant, toolUse asked for lookup as call-a/);
});
