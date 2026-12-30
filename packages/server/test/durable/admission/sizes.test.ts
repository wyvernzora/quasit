import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { envelopeText, maxEnvelopeBytes } from "../../../src/durable/frames/envelope.js";
import { admitting, calling, withRevisions } from "../../support/admission.js";
import { toolOf } from "../../support/durable/graph.js";

const most = 67_108_864;
const files = calling("jobs/root", "root");

/** An input whose text takes this many bytes. */
const inputOf = (bytes: number) => ({ text: "x".repeat(bytes - '{"text":""}'.length) });

withRevisions("a run too large for its journal", stored => {
  it("may have a maxBytes of 64 MiB", async () => {
    const { limits } = await admitting(files, stored().store, { limits: { maxBytes: most } });
    expect(limits.maxBytes).toBe(most);
  });

  it("is refused for a maxBytes of one more", async () => {
    await expect(admitting(files, stored().store, { limits: { maxBytes: most + 1 } })).rejects.toMatchObject({
      name: "QuasitError",
      code: codes.invalid,
      message: "The limit maxBytes is 67108865. A durable run can have at most 67108864",
    });
    expect(await stored().rows()).toEqual([]);
  });

  const refusal = {
    name: "QuasitError",
    code: codes.invalid,
    message: "The input cannot be recorded in 67108864 bytes: record_too_large",
  };

  it("may have an input of 64 MiB, whatever its limits", async () => {
    const input = inputOf(most);
    const envelope = await admitting(files, stored().store, { input, limits: { maxBytes: 1 } });
    // Compared as one value, since a difference in so long a text would be printed.
    expect(envelope.input.text === input.text).toBe(true);
  });

  it("is refused for an input of one byte more", async () => {
    await expect(admitting(files, stored().store, { input: inputOf(most + 1) })).rejects.toMatchObject(refusal);
    expect(await stored().rows()).toEqual([]);
  });

  it("is refused for an input that is over only as it is recorded, with the sign of a zero", async () => {
    const input = { ...inputOf(most - '"zero":0,'.length), zero: -0 };
    expect(Buffer.byteLength(JSON.stringify(input))).toBe(most);
    await expect(admitting(files, stored().store, { input })).rejects.toMatchObject(refusal);
    expect(await stored().rows()).toEqual([]);
  });

  it("is refused for a tool whose contract does not fit its envelope", async () => {
    const bound = calling("jobs/root", "root", ["own/tool"]);
    const { contract } = toolOf("own/tool");
    const describing = (description: string) => ({
      tools: [toolOf("own/tool", { contract: { ...contract, description } })],
    });
    const small = await admitting(bound, stored().store, {}, describing(""));
    await stored().delete(small.snapshot.tasks[0]?.revision ?? "");
    const left = maxEnvelopeBytes - Buffer.byteLength(envelopeText(small));
    const refused = admitting(bound, stored().store, {}, describing("x".repeat(left + 1)));
    await expect(refused).rejects.toMatchObject({ code: codes.invalid });
    expect(await stored().rows()).toEqual([]);
    const { terms } = await admitting(bound, stored().store, {}, describing("x".repeat(left)));
    expect(terms.hosts).toHaveLength(1);
  });

  it("may have a plan that fills its envelope, and is refused for one byte more", async () => {
    const planned = (length: number) => ({ answers: { "jobs/one": [{ output: { text: "x".repeat(length) } }] } });
    const input = inputOf(most);
    const small = await admitting(files, stored().store, { input: {}, test: planned(0) });
    await stored().delete(small.snapshot.tasks[0]?.revision ?? "");
    const left = maxEnvelopeBytes - (most - "{}".length) - Buffer.byteLength(envelopeText(small));
    await expect(admitting(files, stored().store, { input, test: planned(left + 1) })).rejects.toMatchObject({
      name: "QuasitError",
      code: codes.invalid,
      message: "The run with its test plan and tasks cannot be recorded in 134217728 bytes: record_too_large",
    });
    expect(await stored().rows()).toEqual([]);
    const { snapshot } = await admitting(files, stored().store, { input, test: planned(left) });
    expect(snapshot.tasks).toHaveLength(1);
  });
});
