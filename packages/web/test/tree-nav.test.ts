import { expect, test } from "vitest";

import { callTree } from "../src/trace.js";
import { reveal, selectionAfterCollapse, treeKey, visibleRows } from "../src/tree-nav.js";

import { corrected } from "./traces.js";

const calls = callTree(corrected, "succeeded");
const none = new Set<string>();
const ids = (collapsed: ReadonlySet<string>) => visibleRows(calls, collapsed).map(row => row.call.id);
const press = (focus: string, key: string, collapsed: ReadonlySet<string> = none) =>
  treeKey(visibleRows(calls, collapsed), collapsed, focus, key);

test("the rows are every call in dispatch order, with its depth and parent, except below a collapsed call", () => {
  const rows = visibleRows(calls, none);
  expect(rows.map(row => [row.call.id, row.depth, row.parent, row.expandable])).toEqual([
    ["root", 0, undefined, true],
    ["get", 1, "root", true],
    ["read", 2, "get", false],
    ["classify", 1, "root", true],
    ["lookup", 2, "classify", false],
    ["route", 1, "root", false],
  ]);
  expect(ids(new Set(["classify"]))).toEqual(["root", "get", "read", "classify", "route"]);
  expect(ids(new Set(["root", "get"]))).toEqual(["root"]);
});

test("Up and Down move through the rows shown, and Home and End go to the first and the last", () => {
  expect(press("get", "ArrowDown")?.focus).toBe("read");
  expect(press("get", "ArrowUp")?.focus).toBe("root");
  expect(press("get", "ArrowDown", new Set(["get"]))?.focus).toBe("classify");
  expect(press("route", "ArrowDown")?.focus).toBe("route");
  expect(press("root", "ArrowUp")?.focus).toBe("root");
  expect(press("lookup", "Home")?.focus).toBe("root");
  expect(press("root", "End")?.focus).toBe("route");
});

test("Right expands a collapsed call, then enters it; on a call that made none it stays", () => {
  const collapsed = new Set(["classify"]);
  const opened = press("classify", "ArrowRight", collapsed);
  expect([opened?.focus, [...(opened?.collapsed ?? [])]]).toEqual(["classify", []]);
  expect(press("classify", "ArrowRight")).toEqual({ focus: "lookup", collapsed: none });
  expect(press("route", "ArrowRight")).toEqual({ focus: "route", collapsed: none });
  // A leaf with rows after it stays too, rather than moving on.
  expect(press("read", "ArrowRight")).toEqual({ focus: "read", collapsed: none });
});

test("Left collapses an expanded call, else goes to the call that made it, and a root stays", () => {
  const closed = press("classify", "ArrowLeft");
  expect([closed?.focus, [...(closed?.collapsed ?? [])]]).toEqual(["classify", ["classify"]]);
  const collapsed = new Set(["classify"]);
  expect(press("classify", "ArrowLeft", collapsed)).toEqual({ focus: "root", collapsed });
  expect(press("lookup", "ArrowLeft")?.focus).toBe("classify");
  expect(press("root", "ArrowLeft", new Set(["root"]))?.focus).toBe("root");
});

test("Enter and Space select the row with focus; another key, or focus on no row shown, does nothing", () => {
  expect(press("get", "Enter")).toEqual({ focus: "get", collapsed: none, select: "get" });
  expect(press("get", " ")?.select).toBe("get");
  expect(press("get", "a")).toBeUndefined();
  expect(press("lookup", "ArrowDown", new Set(["classify"]))).toBeUndefined();
});

test("revealing a call expands the calls above it and leaves the others collapsed", () => {
  expect([...reveal(new Set(["root", "classify", "get"]), ["root", "classify"])]).toEqual(["get"]);
  const collapsed = new Set(["get"]);
  expect(reveal(collapsed, ["root", "classify"])).toBe(collapsed);
});

test("collapsing a call above the selected one moves the selection to the outermost collapsed call above it", () => {
  expect(selectionAfterCollapse(calls, new Set(["classify"]), "lookup")).toBe("classify");
  expect(selectionAfterCollapse(calls, new Set(["root", "classify"]), "lookup")).toBe("root");
  // A collapse elsewhere, or of the selected call itself, leaves the selection where it is.
  expect(selectionAfterCollapse(calls, new Set(["get"]), "lookup")).toBe("lookup");
  expect(selectionAfterCollapse(calls, new Set(["classify"]), "classify")).toBe("classify");
  expect(selectionAfterCollapse(calls, new Set(["classify"]), undefined)).toBeUndefined();
});
