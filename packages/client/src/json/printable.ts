/** DEL, the C1 controls, among them the 8-bit CSI, and the bidirectional controls, which JSON leaves unescaped. */
const unsafe = /[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** Escape what a terminal could act on in foreign text, such as a tool description. Only strings hold such characters. */
export const printable = (json: string) =>
  json.replace(unsafe, character => "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"));
