import { codes, QuasitError } from "@quasit/client";

export class ItemError extends Error {}

/** Only adapter diagnostics and known error categories are safe to return as item data. */
export function itemError(error: unknown, invoked: boolean) {
  if (error instanceof ItemError) return error;
  if (error instanceof QuasitError) {
    switch (error.code) {
      case codes.timeout:
        if (!invoked) return new Error("Quasit request timed out.");
        return new Error("Quasit request timed out. Pending tool actions may have completed.");
      case codes.unavailable:
        return new Error("Quasit worker or model unavailable. Check the selected target.");
      case codes.busy:
        return new Error("Quasit worker is busy.");
      case codes.provider:
        return new Error("Quasit model provider failed.");
      case codes.tool:
        if (!invoked) return new Error("Tool request rejected before any connected tool ran.");
        return new Error("Connected tool failed. Its outcome may be unknown.");
      case codes.disconnected:
        if (!invoked) return new Error("Quasit connection lost. The job may have completed.");
        return new Error("Quasit connection lost. The job or a tool action may have completed. Check before retrying.");
      case codes.limit:
        return new Error("Quasit job exceeded a worker limit.");
      case codes.structured:
        return new Error("Quasit exhausted structured corrections without a valid submission.");
      case codes.invalid:
        return new Error("Quasit rejected the job parameters.");
      case codes.cancelled:
        return new Error("Quasit job was cancelled.");
    }
  }
  return new Error("Quasit job failed.");
}
