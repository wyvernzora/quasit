import { access } from "./runtime.js";

type Answer = () => Response | Promise<Response>;

const json = (body: object, status = 200) => globalThis.Response.json(body, { status });

/** What no answer, error or line of a log may have: a token, what stands for the code between machines and a text. */
export const sentinels = ["private-", "s3cr3t"];

/** What the provider says when it is asked whether the person has entered the code. */
export const pending: Answer = () => json({ error: { code: "deviceauth_authorization_pending" } }, 403);
export const confirmed: Answer = () => json({ authorization_code: "private-code", code_verifier: "private-key" });
export const refused: Answer = () => json({ error: { code: "denied", message: "s3cr3t refusal" } }, 400);

const steps: Partial<Record<string, "code" | "poll" | "exchange">> = {
  "/api/accounts/deviceauth/usercode": "code",
  "/api/accounts/deviceauth/token": "poll",
  "/oauth/token": "exchange",
};

/** OpenAI as Pi signs in there, whose answers a test sets. What is asked of anybody else goes to `others`. */
export function codexAccount(others: typeof fetch = () => Promise.reject(new Error("No network in tests"))) {
  const asked: unknown[] = [];
  const account = {
    asked,
    /** Another one each time. */
    code: (() => {
      const user_code = `CODE-${String(asked.length)}`;
      return json({ device_auth_id: "private-device", user_code, interval: "1" });
    }) as Answer,
    poll: pending,
    exchange: (() =>
      json({ access_token: access("fresh"), refresh_token: "private-refresh", expires_in: 3600 })) as Answer,
  };
  const ask: typeof fetch = async (input, init) => {
    const { host, pathname } = new URL(input instanceof Request ? input.url : input);
    if (host !== "auth.openai.com") {
      return others(input, init);
    }
    const step = steps[pathname];
    asked.push(step);
    return step ? account[step]() : json({}, 404);
  };
  return Object.assign(account, { fetch: ask });
}
