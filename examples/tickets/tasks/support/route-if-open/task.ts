interface Input {
  id: string;
  version: number;
  queue: "orders" | "general" | "review";
}

interface Output {
  applied: boolean;
}

interface Context {
  tools: { write(input: Input): Promise<Output> };
}

export default async function routeIfOpen(input: Input, { tools }: Context): Promise<Output> {
  // The host checks both conditions atomically with the write.
  return tools.write(input);
}
