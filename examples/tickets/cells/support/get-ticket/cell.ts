interface Input {
  id: string;
}

interface Ticket extends Input {
  version: number;
  open: boolean;
  message: string;
  orderRef: string;
}

interface Context {
  tools: { read(input: Input): Promise<Ticket> };
}

export default async function getTicket(input: Input, { tools }: Context): Promise<Ticket> {
  return tools.read(input);
}
