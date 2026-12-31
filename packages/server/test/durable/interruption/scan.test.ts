import { expect, it } from "vitest";

import { ReplayError } from "@quasit/core";

import { namedStep } from "../../../dist/durable/interruption/scan.js";
import { stepNameForm } from "../../../dist/durable/journal/open.js";

import { digestOf, nameOf } from "./saved.js";

const { epoch, protocol, discovery } = stepNameForm;
const digest = digestOf("a");

it("the parts of the name of a step of this server are read", () => {
  expect(namedStep(4, nameOf("call", "0/1"))).toEqual({ epoch, protocol, tag: "leaf-open", path: "0/1", digest });
});

it.each([
  ["a newer epoch", [epoch + 1, protocol, "0/1", "open", digest].join(":")],
  ["an older epoch", [epoch - 1, protocol, "0/1", "open", digest].join(":")],
  ["a newer protocol", [epoch, protocol + 1, "0/1", "open", digest].join(":")],
  ["an older protocol", [epoch, protocol - 1, "0/1", "open", digest].join(":")],
  ["a name of another form", nameOf("timer", "0/1")],
  ["the name of the discovery", discovery],
])("a step with %s is refused, by its number alone", (_, name) => {
  expect(() => namedStep(4, name)).toThrow(new ReplayError("The saved step 4 is not one of this server's"));
});
