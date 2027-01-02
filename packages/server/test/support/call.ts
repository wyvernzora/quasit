import { request } from "node:http";

import { answerFault } from "./api-document.js";

/** The body as JSON, or as the text itself when it is not JSON, so that an assertion shows what came back. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export interface Answer {
  status: number | undefined;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  json: unknown;
}

/**
 * One request over loopback, read to the end. A body is sent as `application/json` unless headers say not, and with a
 * `Content-Length` unless they ask for `Transfer-Encoding: chunked`.
 */
export function call(
  port: number,
  method: string,
  path: string,
  body?: string | Uint8Array,
  headers: Record<string, string | string[]> = {},
) {
  return new Promise<Answer>((resolve, reject) => {
    const type = body === undefined ? {} : { "content-type": "application/json" };
    const sent = request({ host: "127.0.0.1", port, method, path, headers: { ...type, ...headers } }, response => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (text += chunk));
      response.on("end", () => {
        // An answer of a documented operation must be the one the API document describes.
        const fault = answerFault(method, path, response.statusCode, text);
        if (fault !== undefined) {
          reject(new Error(fault));
          return;
        }
        const json = parsed(text);
        resolve({ status: response.statusCode, headers: response.headers, text, json });
      });
    });
    sent.on("error", reject);
    sent.end(body);
  });
}
