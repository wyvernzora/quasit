/** `text` as a text area holds it, each line end as `\n`. React would reset it, and its caret, over any other. */
export const inTextArea = (text: string) => text.replaceAll(/\r\n?/g, "\n");

/**
 * What was typed into a text area, with the line ends of the field's `original` text.
 *
 * shortcut: over an original that mixes line ends, every line gets one of them, `\r\n` before `\r` before `\n`; an
 * editor of whole files must map each line.
 */
export const fromTextArea = (original: string, typed: string) => typed.replaceAll("\n", lineEndOf(original));

const lineEndOf = (text: string) => ["\r\n", "\r"].find(end => text.includes(end)) ?? "\n";
