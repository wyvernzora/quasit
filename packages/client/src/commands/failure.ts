import { printable } from "../json/printable.js";
import { ClientError } from "../server/request.js";

/** The line a command prints for a failure: a client error's own line, or `otherwise` for anything else. */
export const failureLine = (error: unknown, otherwise: string) =>
  error instanceof ClientError ? printable(error.message) : otherwise;
