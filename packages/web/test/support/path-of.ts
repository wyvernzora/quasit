import type { Sender } from "@quasit/api";

/** The path and the query that a function of the generated client builds for a request. */
export async function pathOf(request: (options: { via: Sender }) => Promise<unknown>) {
  let sent: string | undefined;
  await request({
    via: path => {
      sent = path;
      return Promise.resolve();
    },
  });
  return sent;
}
