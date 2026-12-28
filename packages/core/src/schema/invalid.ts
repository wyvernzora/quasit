import { codes, QuasitError } from "../errors.js";

export function invalid(reason: string) {
  return new QuasitError(codes.invalid, "Expected a supported object-root JSON Schema. " + reason);
}

export function pointer(key: string) {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}
