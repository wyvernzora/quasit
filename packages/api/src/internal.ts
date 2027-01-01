import type { ApiDocument } from "./document.js";
import whole from "./generated/whole.json" with { type: "json" };

/** The document with the operations marked `x-internal` too, which no server serves yet and `apiDocument` leaves out. */
export const wholeDocument = whole as unknown as ApiDocument;
