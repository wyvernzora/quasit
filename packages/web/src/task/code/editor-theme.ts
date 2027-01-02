import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { EditorView } from "codemirror";

const tint = (name: string, percent: number) => `color-mix(in srgb, var(--${name}) ${String(percent)}%, transparent)`;

/** The library draws both marks of a problem with `data:` images, which the page's security policy blocks. */
const marks = (severity: string, color: string) => ({
  [".cm-lintRange-" + severity]: {
    backgroundImage: "none",
    textDecoration: `underline wavy var(--${color})`,
    textDecorationSkipInk: "none",
  },
  [".cm-lint-marker-" + severity]: {
    content: "normal",
    background: `radial-gradient(circle closest-side, var(--${color}) 65%, transparent 70%)`,
  },
});

/**
 * The editor in the console's colours, which follow the system's scheme by themselves. It fills the Code tab's column
 * and scrolls on its own, in the code view's type. A selector here is as long as the one of basicSetup that it beats.
 */
export const editorTheme = EditorView.theme({
  "&": { height: "100%", fontSize: "12.5px", backgroundColor: "var(--page)", color: "var(--foreground)" },
  "&.cm-focused": { outline: "1px dotted var(--foreground)" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "19px" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  // The active line lies over the selection, so both have to let the other through.
  ".cm-activeLine": { backgroundColor: tint("run", 7) },
  ".cm-selectionBackground": { background: "var(--hairline)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { background: tint("run", 22) },
  ".cm-selectionMatch": { backgroundColor: tint("ok", 22) },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: tint("ok", 30) },
  "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: tint("bad", 30) },
  ".cm-searchMatch": { backgroundColor: tint("warn", 22) },
  ".cm-searchMatch-selected": { outline: "1px solid var(--warn)" },
  ".cm-specialChar": { color: "var(--bad)" },
  ".cm-gutters": {
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
    borderColor: "var(--hairline)",
  },
  ".cm-activeLineGutter": { backgroundColor: tint("run", 14), color: "var(--foreground)" },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--muted)",
    borderColor: "var(--rule)",
    color: "var(--muted-foreground)",
  },
  ".cm-panels": { backgroundColor: "var(--muted)", color: "var(--foreground)" },
  ".cm-panels-top": { borderBottom: "1px solid var(--rule)" },
  ".cm-panels-bottom": { borderTop: "1px solid var(--rule)" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "var(--card)", border: "1px solid var(--rule)" },
  ".cm-button:active": { backgroundImage: "none", backgroundColor: "var(--accent)" },
  ".cm-textfield": { backgroundColor: "var(--page)", border: "1px solid var(--rule)" },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
  },
  ".cm-tooltip-section:not(:first-child)": { borderTop: "1px solid var(--border)" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { background: "var(--run)", color: "var(--page)" },
  ".cm-panel.cm-panel-lint ul [aria-selected]": { backgroundColor: "var(--accent)" },
  ".cm-diagnostic-error": { borderLeftColor: "var(--bad)" },
  ".cm-diagnostic-warning": { borderLeftColor: "var(--warn)" },
  ...marks("warning", "warn"),
  ...marks("error", "bad"),
  ".cm-lintRange-active": { backgroundColor: "var(--bad-fill)" },
  ".cm-lintPoint:after": { borderBottomColor: "var(--bad)" },
});

/** The colours of the read-only code view. It replaces the style of basicSetup, so it keeps that one's type faces. */
export const highlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.bool, tags.atom], color: "var(--code-keyword)" },
    { tag: [tags.string, tags.escape, tags.url], color: "var(--code-string)" },
    { tag: [tags.comment, tags.meta], color: "var(--code-comment)" },
    { tag: tags.number, color: "var(--code-number)" },
    { tag: tags.definition(tags.propertyName), color: "var(--json-key)" },
    { tag: tags.invalid, color: "var(--bad)" },
    { tag: tags.heading, fontWeight: "bold", textDecoration: "underline" },
    { tag: tags.strong, fontWeight: "bold" },
    { tag: tags.emphasis, fontStyle: "italic" },
    { tag: tags.strikethrough, textDecoration: "line-through" },
    { tag: tags.link, textDecoration: "underline" },
  ]),
);
