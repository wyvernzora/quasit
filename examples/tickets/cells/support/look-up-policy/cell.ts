type Input = Record<string, never>;

interface Output {
  policy: string;
}

interface Context {
  tools: { read(input: Input): Promise<Output> };
}

export default async function lookUpPolicy(input: Input, { tools }: Context): Promise<Output> {
  return tools.read(input);
}
