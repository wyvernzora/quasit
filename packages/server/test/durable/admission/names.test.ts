import { expect, it } from "vitest";

import { overlongCall } from "../../../src/durable/admission/names.js";
import { graphOf, taskOf } from "../../support/durable/graph.js";

const room = 50_000;
/** The bytes of a path at this level: `0`, then a slash and a number of up to 16 digits for each level. */
const pathBytes = (level: number) => 1 + 17 * level;
/** A tool's name of as many bytes as a record has left for it at this level, and `more`. */
const toolAt = (level: number, more = 0) => "a/" + "b".repeat(room - pathBytes(level) - 2 + more);

type Tasks = Parameters<typeof graphOf>;

const overlongOf = (tasks: Tasks, maxDepth = 16) => overlongCall(graphOf(...tasks), maxDepth, () => undefined);

/** A chain of three tasks, the last of which calls `tool`. */
const chain = (tool: string): Tasks => [taskOf("root", ["step"]), taskOf("step", ["deep"]), taskOf("deep", [tool])];

it("a call is too long from one byte over the room of a record on", () => {
  expect(overlongOf([taskOf("root", [toolAt(1)])])).toBeUndefined();
  const target = toolAt(1, 1);
  expect(overlongOf([taskOf("root", [target])])).toEqual({ target, bytes: room + 1 });
});

it("a name is judged by its deepest call", () => {
  expect(overlongOf(chain(toolAt(3)))).toBeUndefined();
  const target = toolAt(3, 1);
  const [, ...others] = chain(target);
  expect(overlongOf([taskOf("root", [target, "step"]), ...others])).toMatchObject({ target });
});

it("only the calls count that maxDepth lets a run make, and the refused ones one level below", () => {
  const target = toolAt(3, 1);
  expect(overlongOf(chain(target), 2)).toMatchObject({ target });
  expect(overlongOf(chain(target), 1)).toBeUndefined();
});

it("a cycle of tasks counts as deep as the tasks could nest without one", () => {
  const cycle = (tool: string): Tasks => [
    taskOf("root", ["ping"]),
    taskOf("ping", ["pong"]),
    taskOf("pong", ["ping", tool]),
  ];
  const target = toolAt(3, 1);
  expect(overlongOf(cycle(target))).toMatchObject({ target });
  expect(overlongOf(cycle(toolAt(3)), 100)).toBeUndefined();
});

it("the bytes of a name count as a record escapes it, and a task's driver and revision count too", () => {
  // Each NUL takes six bytes, the quote two and the letter two.
  const name = '"é' + "\u0000".repeat(8000);
  const overlong = (pad: number) => {
    const called = taskOf(name + "a".repeat(pad));
    const { revision, manifest } = called;
    const left = room - pathBytes(1) - 48_004 - manifest.driver.length - revision.length;
    return { left, found: overlongOf([taskOf("root", [manifest.name]), called]) };
  };
  const { left } = overlong(0);
  expect(overlong(left).found).toBeUndefined();
  expect(overlong(left + 1).found).toMatchObject({ bytes: room + 1 });
});
