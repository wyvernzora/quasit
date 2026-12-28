import { ApiError } from "../../api/client.js";

import { storeOffText } from "./form.js";

/**
 * What a write refused for the secrets it carried says under Secret, in the page's own words: never the server's
 * message, which names a rule at `/secrets`, nor the network's. None for a refusal of the document.
 */
export function secretRefusal(error: ApiError) {
  if (error.status === 403 && error.code === "secrets_off") {
    return storeOffText;
  }
  if (error.status === 400 && / at \/secrets\b/.test(error.message)) {
    return "The server refused the value: it must be visible ASCII characters and spaces between them.";
  }
  return undefined;
}

/** A failed answer in the page's own words: its status and, when it looks like one, its code, never its message. */
export const answeredText = ({ status, code }: ApiError) =>
  "The server answered " + String(status) + (/^[a-z_]{1,64}$/.test(code) ? " " + code : "") + ".";
