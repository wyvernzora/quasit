import { expect, test, vi } from "vitest";

import { completion } from "../../src/connections/drawer/settle.js";
import { sharedText } from "../../src/connections/words.js";
import { closer, drawerShown } from "../../src/connections/drawer/place.js";

test("a secret other connections name too says under the field that a new value applies to each", () => {
  expect(sharedText(["crm-eu"])).toBe("Shared with crm-eu: a new value applies to each.");
  expect(sharedText(["crm-eu", "crm-us"])).toBe("Shared with crm-eu, crm-us: a new value applies to each.");
});

test("the drawer is drawn only while the screen is shown at the place it was opened on", () => {
  const onList = { editing: undefined, toSecret: false, place: "" };
  const onCrm = { editing: "crm", toSecret: true, place: "crm" };
  expect(drawerShown(onList, true, undefined)).toBe(onList);
  expect(drawerShown(onCrm, true, "crm")).toBe(onCrm);
  expect(drawerShown(onCrm, true, "tickets")).toBeUndefined();
  expect(drawerShown(onCrm, true, undefined)).toBeUndefined();
  expect(drawerShown(onList, true, "crm")).toBeUndefined();
  expect(drawerShown(onCrm, false, "crm")).toBeUndefined();
  expect(drawerShown(undefined, true, undefined)).toBeUndefined();
});

test("Escape, the close button and Cancel do nothing while a save is in flight", () => {
  const onClose = vi.fn();
  closer(true, onClose)();
  expect(onClose).not.toHaveBeenCalled();
  closer(false, onClose)();
  expect(onClose).toHaveBeenCalledOnce();
});

test("a save settling after its drawer is gone touches no drawer and says in a toast what came of it", () => {
  const form = { kind: "mcp", name: "crm", url: "u", secret: "", header: "Authorization" } as const;
  const saved = { form, errors: {}, toast: "Saved crm. Applied at once." };
  const failed = { form, errors: { url: "The server refused this: Bad" } };
  expect(completion(saved, true, "crm")).toEqual({
    settles: true,
    closes: true,
    toast: "Saved crm. Applied at once.",
  });
  expect(completion(failed, true, "crm")).toEqual({ settles: true, closes: false, toast: undefined });
  expect(completion(saved, false, "crm")).toEqual({
    settles: false,
    closes: false,
    toast: "Saved crm. Applied at once.",
  });
  expect(completion(failed, false, "crm")).toEqual({
    settles: false,
    closes: false,
    toast: "Connection crm was not saved.",
  });
  // A save whose end is not known never says it was not saved.
  const unknown = { form, errors: {}, refused: "The server did not answer", unknown: true } as const;
  expect(completion(unknown, false, "crm")).toEqual({
    settles: false,
    closes: false,
    toast: "The server did not confirm the save, so whether crm was saved is not known.",
  });
  expect(completion(unknown, true, "crm")).toEqual({ settles: true, closes: false, toast: undefined });
});
