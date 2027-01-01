import { expect, it } from "vitest";

import { differingSelector } from "../../../dist/durable/admission/selectors.js";
import { madeUpSelectors } from "../../support/saved/made-up-selectors.js";

it("tells a member that the form does not have as another form, and not by its name", () => {
  const more = { ...madeUpSelectors, later: 1 };
  expect(differingSelector(madeUpSelectors, more)).toBe("form");
  expect(differingSelector(more, madeUpSelectors)).toBe("form");
});
