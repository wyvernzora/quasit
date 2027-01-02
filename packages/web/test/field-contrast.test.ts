import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

const css = readFileSync(new URL("../src/console.css", import.meta.url), "utf8");
const dark = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"));

/** A colour token's value, the first in `text` that sets it. */
const token = (text: string, name: string) =>
  /^\s*--(?:[\w-]+): (#[0-9a-f]{6});/m.exec(text.slice(text.indexOf("--" + name + ":")))?.[1] ?? "";

/** A colour's relative luminance, as WCAG defines it. */
function luminance(hex: string) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map(at => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string) => {
  const [light, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
};

test("a field's border stands 3:1 off the panel it sits on, in both schemes", () => {
  expect(contrast(token(css, "input"), token(css, "card"))).toBeGreaterThanOrEqual(3);
  expect(contrast(token(dark, "input"), token(dark, "card"))).toBeGreaterThanOrEqual(3);
  expect(contrast(token(dark, "input"), token(dark, "page"))).toBeGreaterThanOrEqual(3);
});

test("the count beside Notifications stands 4.5:1 off its badge, in both schemes", () => {
  const ink = token(css, "sidebar-primary-foreground");
  expect(contrast(ink, token(css, "sidebar-primary"))).toBeGreaterThanOrEqual(4.5);
  expect(contrast(ink, token(dark, "sidebar-primary"))).toBeGreaterThanOrEqual(4.5);
});
