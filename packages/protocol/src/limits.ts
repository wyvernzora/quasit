import { validator } from "./validator.js";
import type { Limits } from "./wire.generated.js";

export type { Limits } from "./wire.generated.js";
/** Maximum UTF-8 bytes in a wire message, including the terminating newline. */
export const MAX_FRAME = 1024 * 1024;
export const maxPending = 128;
export const limitsSchema = validator<Limits>("limits.json");
