import { describe, expect, test, vi } from "vitest";

import { scriptedSubmissions } from "../../../packages/runtime/test/scripted-submissions.js";
import classification from "../../../packages/runtime/test/structured-output/classification.json" with { type: "json" };
import decisions from "../../../packages/runtime/test/structured-output/decisions.json" with { type: "json" };
import identifiers from "../../../packages/runtime/test/structured-output/identifiers.json" with { type: "json" };

import { data } from "./fixture.js";
import { langchain, parserExecution, parserNode, realParser } from "./parser-fixture.js";

for (const { name, schema, valid, alternative, invalid } of [classification, decisions, identifiers]) {
  describe(name, () => {
    for (const mode of ["explicit", "connected", "real parser"]) {
      test.skipIf(mode === "real parser" && !langchain)(
        mode + " corrects in session and pairs only submissions",
        async () => {
          const [bad] = invalid;
          if (!bad) throw new Error("Missing invalid fixture");
          const server = await scriptedSubmissions(data.token, [bad.value, valid, JSON.stringify(valid), alternative]);
          const node = parserNode(schema);
          const parser =
            mode === "real parser"
              ? await realParser(node)
              : { parse: (text: string) => Promise.resolve(JSON.parse(text) as unknown) };
          const parse = vi.spyOn(parser, "parse");
          const settings = { model: server.model };
          const { context, run } =
            mode === "explicit"
              ? parserExecution(server.port, {
                  ...settings,
                  outputMode: "schema",
                  outputSchema: JSON.stringify(schema),
                })
              : parserExecution(server.port, settings, node);
          context.getInputConnectionData.mockResolvedValue(parser);
          const [items] = await run();
          expect(items?.map(item => item.json.output)).toStrictEqual([valid, alternative]);
          expect(items?.map(item => item.pairedItem)).toEqual([{ item: 0 }, { item: 1 }]);
          expect(parse.mock.calls).toEqual(
            mode === "explicit" ? [] : [valid, alternative].map(output => [JSON.stringify({ output })]),
          );
          expect(server.calls()).toBe(4);
          expect(server.stats()).toMatchObject({ opened: 2, closed: 2, retries: { validation: 1, missing: 1 } });
        },
      );
    }
  });
}

test("text-only and invalid turns exhaust corrections without calling the parser", async () => {
  const text = JSON.stringify(classification.valid);
  const server = await scriptedSubmissions(data.token, [text, text, text, {}, {}, {}]);
  const { context, run } = parserExecution(server.port, { model: server.model }, parserNode(classification.schema));
  const parse = vi.fn();
  context.getInputConnectionData.mockResolvedValue({ parse });
  context.continueOnFail = () => true;
  const [items] = await run();
  expect(items?.map(item => item.json.error)).toEqual([
    expect.stringContaining("exhausted"),
    expect.stringContaining("exhausted"),
  ]);
  expect(parse).not.toHaveBeenCalled();
  expect(server.calls()).toBe(6);
});
