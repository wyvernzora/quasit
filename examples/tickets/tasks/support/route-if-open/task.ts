import type { Context, Input, Output } from "./types.js";

export default async function routeIfOpen(input: Input, { tools }: Context): Promise<Output> {
  // The host checks both conditions atomically with the write.
  return tools.write(input);
}
