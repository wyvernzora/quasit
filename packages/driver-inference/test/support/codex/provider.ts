import { zstdDecompressSync } from "node:zlib";

function reply() {
  const item = {
    id: "msg_1",
    type: "message",
    role: "assistant",
    content: [{ type: "output_text", text: "ok" }],
  };
  const events = [
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "resp_1", status: "completed", output: [item] } },
  ];
  return new globalThis.Response(events.map(event => "data: " + JSON.stringify(event) + "\n\n").join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

export function intercept(requests: unknown[], started: (value: undefined) => void, resume: Promise<void>) {
  return async (url: string, options: RequestInit): Promise<Response> => {
    const headers = new Headers(options.headers);
    const body = options.body;
    if (url === "https://auth.openai.com/oauth/token") {
      if (!(body instanceof URLSearchParams)) {
        throw new Error("Expected token form");
      }
      started(undefined);
      requests.push({ grant: body.get("grant_type"), refresh: body.get("refresh_token") });
      if (body.get("refresh_token") !== "private-refresh") {
        return globalThis.Response.json(
          { error: "invalid_grant", error_description: "private-error" },
          { status: 400 },
        );
      }
      await resume;
      const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "private-account" } };
      const access = "private-access." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".rotated";
      return globalThis.Response.json({
        access_token: access,
        refresh_token: "private-rotated",
        expires_in: 3600,
      });
    }
    if (url === "https://chatgpt.com/backend-api/codex/responses") {
      const json = typeof body === "string" ? body : zstdDecompressSync(await new Response(body).bytes()).toString();
      const { input, model, reasoning } = JSON.parse(json) as {
        input: unknown;
        model: string;
        reasoning?: { effort?: string };
      };
      const authorization = headers.get("authorization");
      requests.push({
        authorization,
        account: headers.get("chatgpt-account-id"),
        input,
        model,
        effort: reasoning?.effort,
      });
      if (authorization?.endsWith(".rejected")) {
        return globalThis.Response.json({ error: { message: "private-error" } }, { status: 401 });
      }
      return reply();
    }
    throw new Error("Unexpected provider request");
  };
}
