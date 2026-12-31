import { setImmediate } from "node:timers/promises";

import type { Journal } from "@quasit/core";

import { type attemptOn, memoryJournal } from "./journal.js";

/** Something that a test holds, and that tells when it was reached. */
export function latch<T = undefined>() {
  const reached = Promise.withResolvers<undefined>();
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const pass = () => {
    reached.resolve(undefined);
    return promise;
  };
  return { reached: reached.promise, pass, resolve, reject };
}

/** A journal that stores one step, named `<kind> <path>`, only once the test lets it, or fails there. */
export function holding(place: string) {
  const memory = memoryJournal();
  const held = latch();
  const record: Journal["record"] = async (position, name, step, write) => {
    if (`${step.kind} ${step.path}` === place) {
      await held.pass();
    }
    return memory.record(position, name, step, write);
  };
  return { journal: { ...memory, record }, held };
}

/** Let all go on that can. */
export async function goOn() {
  for (let turn = 0; turn < 10; turn++) {
    await setImmediate();
  }
}

/** What has settled of an evaluation once all that could go on did, by name. */
export async function settledOf(run: Pick<ReturnType<typeof attemptOn>, "response" | "result" | "settled">) {
  const done: string[] = [];
  for (const name of ["response", "result", "settled"] as const) {
    const note = () => done.push(name);
    run[name].then(note, note);
  }
  await goOn();
  return done;
}
