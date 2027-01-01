import { expect, it } from "vitest";

import { digestOf } from "../../../dist/durable/admission/catalog.js";
import { KeyRing } from "../../../dist/durable/key-ring.js";
import { openedArgument, requireAdmitted, suppliedArgument } from "../../../dist/saved/read/argument.js";
import { fakeKey } from "../../support/fake-key.js";
import { madeUpSelectors } from "../../support/saved/made-up-selectors.js";
import { openSelectors, sealSelectors } from "../../support/saved/sealed-selectors.js";

const sealed = await sealSelectors("r1", madeUpSelectors);

it("opens the one string that a run was given, and says which bytes it had", async () => {
  const opened = await suppliedArgument("r1", [sealed], openSelectors);
  expect(opened).toEqual({ digest: digestOf(sealed), selectors: madeUpSelectors });
  expect(() => {
    requireAdmitted(opened, { digest: digestOf(sealed), selectors: madeUpSelectors });
  }).not.toThrow();
});

it.each<[string, readonly unknown[]]>([
  ["nothing", []],
  ["one more argument", [sealed, sealed]],
  ["one more that is undefined", [sealed, undefined]],
  ["what is no string", [{ sealed }]],
])("refuses a run that was given %s", async (_, given) => {
  await expect(suppliedArgument("r1", given, openSelectors)).rejects.toMatchObject({ damage: "invalid_shape" });
});

it("tells an argument of another run from one whose key is not there, and quotes neither", async () => {
  await expect(openedArgument("r2", sealed, openSelectors)).rejects.toThrow(/^unreadable$/);
  await expect(openedArgument("r1", "a private text", openSelectors)).rejects.toThrow(/^unreadable$/);
  const retired = new KeyRing("retired", { retired: fakeKey(7) });
  const unknown = await sealSelectors("r1", madeUpSelectors, retired);
  await expect(openedArgument("r1", unknown, openSelectors)).rejects.toThrow(/^key_missing$/);
});

it("refuses an argument of other bytes, or of other selectors, than the admitted one", () => {
  const admitted = { digest: digestOf(sealed), selectors: madeUpSelectors };
  expect(() => {
    requireAdmitted({ ...admitted, digest: digestOf("other") }, admitted);
  }).toThrow(/^digest_mismatch$/);
  expect(() => {
    requireAdmitted({ ...admitted, selectors: { ...madeUpSelectors, origin: "trigger" } }, admitted);
  }).toThrow(/^selector_mismatch: origin$/);
});
