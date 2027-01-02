import { expect, it } from "vitest";

import * as examples from "../../support/saved/examples.js";

/** What the other side reads, after the value was JSON in UTF-8. */
const transported = async <Value>(value: Value) => (await Response.json(value).json()) as Value;

it("carries the exact input of a case, its key order and the sign of its zero", async () => {
  const authored = String.raw`{ "zone": -0, "note": "one\r\ntwo", "10": "later", "2": "sooner" }`;
  const read = await transported(examples.coherentRead.expected);
  const save = await transported(examples.saveBesideUnrelatedError.request);
  for (const text of [read.cases[0].inputText, save.edits[1].inputText]) {
    expect(text).toBe(authored);
    const input = JSON.parse(text) as { readonly zone: number; readonly note: string };
    expect(Object.is(input.zone, -0)).toBe(true);
    expect(input.note).toBe("one\r\ntwo");
  }
  const rewritten = JSON.stringify(JSON.parse(authored));
  expect(rewritten).toBe(String.raw`{"2":"sooner","10":"later","zone":0,"note":"one\r\ntwo"}`);
});

it("carries every example unchanged, with decimal text for each sequence", async () => {
  const sent = { ...examples };
  const received = await transported(sent);
  expect(received).toStrictEqual(sent);
  const names = new Set<string>();
  const sequences: unknown[] = [];
  JSON.stringify(received, (key, value: unknown) => {
    if (key.endsWith("Seq")) {
      names.add(key);
      sequences.push(value);
    }
    return value;
  });
  expect([...names].sort()).toEqual(["codeSeq", "draftSeq", "labelSeq", "visibleSeq"]);
  for (const sequence of sequences) {
    expect(sequence).toEqual(expect.stringMatching(/^(0|[1-9]\d*)$/));
  }
});
