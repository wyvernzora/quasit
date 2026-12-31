import { expect, it, onTestFinished, vi } from "vitest";

import { preparationLimits } from "../../../src/saved/prepare/limits.js";
import { prepareTask } from "../../../src/saved/prepare/task.js";
import { taskFormats } from "../../../src/server/drivers.js";
import { stored } from "../../support/saved/stored-task.js";

it("only an error of the text is a mistake in the options", () => {
  const prepare = (options: string) => prepareTask(stored({ options }), taskFormats, preparationLimits);
  expect(prepare('{"model":')).toMatchObject({ state: "refused", diagnostic: { code: "malformed" } });

  const failure = new Error("Unexpected end of JSON input");
  const parse = vi.spyOn(JSON, "parse").mockImplementationOnce(() => {
    throw failure;
  });
  onTestFinished(() => {
    parse.mockRestore();
  });
  expect(() => prepare("{}")).toThrow(failure);
});
