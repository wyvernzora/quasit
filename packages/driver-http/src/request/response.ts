function declaresJson(contentType: string | null) {
  const type = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  return type === "application/json" || (type.startsWith("application/") && type.endsWith("+json"));
}

/** Whether the headers say where the body ends. If not, it ends with the connection, as does a body that was cut. */
function declaresEnd(headers: Headers) {
  const lastCoding = headers.get("transfer-encoding")?.split(",").at(-1)?.trim().toLowerCase();
  return lastCoding === undefined ? headers.has("content-length") : lastCoding === "chunked";
}

/** Stop reading past the cap. Leaving the loop cancels the body, which closes the connection. */
async function readBody(body: ReadableStream<Uint8Array> | null, cap: number) {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of body ?? []) {
    total += chunk.byteLength;
    if (total > cap) {
      return undefined;
    }
    chunks.push(chunk);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * Any status is a result. A JSON body that does not parse is returned as text. Undefined past the cap. Fails for a
 * body that cannot be told from a part of one.
 */
export async function readResponse(response: Response, cap: number) {
  const { status } = response;
  if (response.body && !declaresEnd(response.headers)) {
    await response.body.cancel();
    throw new Error("Nothing shows whether the body is whole");
  }
  const text = await readBody(response.body, cap);
  if (text === undefined) {
    return undefined;
  }
  if (declaresJson(response.headers.get("content-type"))) {
    try {
      return { status, json: JSON.parse(text) as unknown };
    } catch {
      // Fall through to the text form.
    }
  }
  return { status, text };
}
