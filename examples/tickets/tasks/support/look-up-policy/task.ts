import type { Context, Input, Output } from "./types.js";

export default async function lookUpPolicy(input: Input, { tools }: Context): Promise<Output> {
  return tools.read(input);
}
